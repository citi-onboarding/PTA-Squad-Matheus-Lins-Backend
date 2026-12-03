import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { OrderNotFoundError } from "../modules/orders/order-credit-check.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import { createErpClient } from "../shared/erp/erp-client.js";
import { createAppOrderCreditCheck } from "./order-credit-check.js";

const NOW = new Date("2026-11-30T15:00:00.000Z");
const ERP_BASE_URL = "https://erp.test";

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let sellerId = 0;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

type ErpStatus = "ATIVO" | "BLOQUEADO" | "INATIVO";
type ErpTitleStatus = "EM_ABERTO" | "VENCIDO" | "PAGO";

interface ErpTitle {
  numero: number;
  valorCentavos: unknown;
  status: ErpTitleStatus;
  /** Customer code the ERP puts on the receivable; the filtered one by default. */
  cliente?: string;
}

/** ERP update time of every record the fake ERP answers (11:00 UTC). */
const ERP_UPDATED_AT = "2026-11-30T08:00:00-03:00";
/** A stored ERP update time later than {@link ERP_UPDATED_AT}. */
const NEWER_THAN_ERP = new Date("2026-11-30T12:00:00.000Z");
/** ERP update time of the customer stored before each check. */
const STORED_UPDATED_AT = new Date("2026-11-29T11:00:00.000Z");

interface Scenario {
  code: string;
  /** Status stored in the portal before the check. */
  storedStatus?: "ACTIVE" | "BLOCKED" | "INACTIVE";
  /** ERP update time stored in the portal before the check. */
  storedErpUpdatedAt?: Date;
  /**
   * What the ERP answers: a customer status, `missing` (404), `down` (503 on
   * every attempt), `daily-limit` (429 asking to wait one hour), or
   * `invalid-customer` (a customer outside the ERP contract).
   */
  erp: ErpStatus | "missing" | "down" | "daily-limit" | "invalid-customer";
  creditLimitCents?: number;
  erpTitles?: ErpTitle[];
  orderTotalCents: number;
  orderStatus?: "DRAFT" | "CREDIT_BLOCKED" | "AWAITING_FINANCE";
}

function erpCustomer(code: string, status: ErpStatus, limit: number) {
  return {
    codigo: code,
    razaoSocial: `Customer ${code}`,
    cnpj: "23775684000107",
    cidade: "Recife",
    uf: "PE",
    segmento: "Construction",
    limiteCreditoCentavos: limit,
    vendedor: "V01",
    dataCadastro: "2021-12-20",
    status,
    atualizadoEm: ERP_UPDATED_AT,
  };
}

function erpTitle(code: string, title: ErpTitle) {
  return {
    numero: title.numero,
    cliente: title.cliente ?? code,
    pedidoErp: 4501,
    parcela: "1/1",
    valorCentavos: title.valorCentavos,
    emissao: "2026-10-05",
    vencimento: title.status === "VENCIDO" ? "2026-11-20" : "2026-12-20",
    pagamento: title.status === "PAGO" ? "2026-11-10" : null,
    status: title.status,
    atualizadoEm: ERP_UPDATED_AT,
  };
}

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function problem(status: number) {
  return json(
    {
      type: "about:blank",
      title: "Problem",
      status,
      detail: `ERP answered ${status}`,
      instance: "/v1",
    },
    status,
    // Retry immediately so the client's retries do not slow the suite.
    status === 503 ? { "Retry-After": "0" } : {},
  );
}

/** Simulates only the ERP HTTP; the ERP client itself is real. */
function fakeErp(scenario: Scenario) {
  const limit = scenario.creditLimitCents ?? 1_000_000;
  return vi.fn<typeof fetch>((input) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (scenario.erp === "down") return Promise.resolve(problem(503));
    if (scenario.erp === "daily-limit")
      return Promise.resolve(
        json({ status: 429 }, 429, { "Retry-After": "3600" }),
      );
    if (url.pathname === `/v1/clientes/${encodeURIComponent(scenario.code)}`) {
      if (scenario.erp === "invalid-customer")
        return Promise.resolve(
          json({ ...erpCustomer(scenario.code, "ATIVO", limit), uf: 26 }),
        );
      return Promise.resolve(
        scenario.erp === "missing"
          ? problem(404)
          : json(erpCustomer(scenario.code, scenario.erp, limit)),
      );
    }
    if (url.pathname === "/v1/titulos") {
      const titles =
        url.searchParams.get("cliente") === scenario.code
          ? (scenario.erpTitles ?? []).map((title) =>
              erpTitle(scenario.code, title),
            )
          : [];
      return Promise.resolve(
        json({
          dados: titles,
          pagina: 1,
          tamanho: 50,
          total: titles.length,
          totalPaginas: 1,
        }),
      );
    }
    return Promise.resolve(problem(404));
  });
}

/** Stores a customer in the portal, as the last sync left it. */
async function storeCustomer(
  code: string,
  {
    creditLimitCents = 1_000_000,
    status = "ACTIVE",
    erpUpdatedAt = STORED_UPDATED_AT,
  }: {
    creditLimitCents?: number | undefined;
    status?: "ACTIVE" | "BLOCKED" | "INACTIVE" | undefined;
    erpUpdatedAt?: Date | undefined;
  } = {},
) {
  await db().customer.create({
    data: {
      code,
      legalName: `Customer ${code}`,
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents,
      sellerCode: "V01",
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status,
      erpUpdatedAt,
    },
  });
}

async function arrange(scenario: Scenario) {
  await storeCustomer(scenario.code, {
    creditLimitCents: scenario.creditLimitCents,
    status: scenario.storedStatus,
    erpUpdatedAt: scenario.storedErpUpdatedAt,
  });
  const order = await db().order.create({
    data: {
      customerCode: scenario.code,
      sellerUserId: sellerId,
      totalCents: scenario.orderTotalCents,
      status: scenario.orderStatus ?? "DRAFT",
    },
  });
  const erpFetch = fakeErp(scenario);
  const checkOrderCredit = createAppOrderCreditCheck({
    database: db(),
    erp: createErpClient({
      baseUrl: ERP_BASE_URL,
      apiKey: "test-erp-key",
      fetch: erpFetch,
    }),
    now: () => NOW,
  });
  return {
    orderId: order.id,
    erpFetch,
    check: () => checkOrderCredit(order.id, sellerId),
    order: () =>
      db().order.findUniqueOrThrow({
        where: { id: order.id },
        include: { history: true },
      }),
    customer: () =>
      db().customer.findUniqueOrThrow({ where: { code: scenario.code } }),
  };
}

/** Stores an ERP receivable of the customer before the check. */
async function storeErpReceivable(
  customerCode: string,
  number: number,
  status: "OPEN" | "PAID",
  erpUpdatedAt: Date,
) {
  await db().receivable.create({
    data: {
      number,
      customerCode,
      erpOrderNumber: 4501,
      installment: "1/1",
      amountCents: 600_000,
      issuedAt: new Date("2026-10-05T03:00:00.000Z"),
      dueAt: new Date("2026-12-20T03:00:00.000Z"),
      paidAt: status === "PAID" ? new Date("2026-11-30T03:00:00.000Z") : null,
      status,
      source: "ERP",
      erpUpdatedAt,
    },
  });
}

/** Limit R$ 10.000,00 with R$ 7.500,00 unpaid (OPEN + OVERDUE) leaves 250000. */
function unpaidOf7500(base: number): ErpTitle[] {
  return [
    { numero: base + 1, valorCentavos: 500_000, status: "EM_ABERTO" },
    { numero: base + 2, valorCentavos: 250_000, status: "VENCIDO" },
    { numero: base + 3, valorCentavos: 100_000, status: "PAGO" },
  ];
}

beforeAll(async () => {
  postgres = await startPostgres("f06_test", process.env.F06_TEST_DATABASE_URL);
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  const seller = await db().user.create({
    data: {
      name: "Seller",
      email: "seller@f06.test",
      passwordHash: "test-hash",
      role: "SELLER",
      sellerCode: "V01",
    },
  });
  sellerId = seller.id;
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F06 / US-006 / RN-01 order within the limit", () => {
  it("allows an order of an ACTIVE customer whose total equals the available limit", async () => {
    const scenario = await arrange({
      code: "F06-ALLOW",
      erp: "ATIVO",
      erpTitles: unpaidOf7500(1000),
      orderTotalCents: 250_000,
    });

    await expect(scenario.check()).resolves.toEqual({
      allowed: true,
      reason: null,
      availableLimitCents: 250_000,
      totalCents: 250_000,
      excessCents: 0,
      customerStatus: "ACTIVE",
    });
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
  });
});

describe("F06 / US-006 / RN-03 / RN-12 order above the limit", () => {
  it("blocks the order, returns limit, total, and excess, and records CREDIT_BLOCKED", async () => {
    const scenario = await arrange({
      code: "F06-OVER",
      erp: "ATIVO",
      erpTitles: unpaidOf7500(2000),
      orderTotalCents: 300_000,
    });

    await expect(scenario.check()).resolves.toEqual({
      allowed: false,
      reason: "CREDIT_LIMIT_EXCEEDED",
      availableLimitCents: 250_000,
      totalCents: 300_000,
      excessCents: 50_000,
      customerStatus: "ACTIVE",
    });
    const order = await scenario.order();
    expect(order.status).toBe("CREDIT_BLOCKED");
    expect(order.history).toEqual([
      expect.objectContaining({
        from: "DRAFT",
        to: "CREDIT_BLOCKED",
        userId: sellerId,
        at: NOW,
      }),
    ]);
  });

  it("counts the excess from a negative available limit", async () => {
    const scenario = await arrange({
      code: "F06-NEGATIVE",
      erp: "ATIVO",
      erpTitles: [
        { numero: 3001, valorCentavos: 1_200_000, status: "VENCIDO" },
      ],
      orderTotalCents: 1,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "CREDIT_LIMIT_EXCEEDED",
      availableLimitCents: -200_000,
      excessCents: 200_001,
    });
  });
});

describe("F06 / US-006 / RN-02 customer not active", () => {
  it.each([
    ["BLOQUEADO", "BLOCKED"],
    ["INATIVO", "INACTIVE"],
  ] as const)(
    "refuses a customer %s in the ERP, stores the status, and keeps the order DRAFT",
    async (erpStatus, portalStatus) => {
      const scenario = await arrange({
        code: `F06-${portalStatus}`,
        storedStatus: "ACTIVE",
        erp: erpStatus,
        orderTotalCents: 1_000,
      });

      await expect(scenario.check()).resolves.toMatchObject({
        allowed: false,
        reason: "CUSTOMER_NOT_ACTIVE",
        customerStatus: portalStatus,
      });
      expect((await scenario.customer()).status).toBe(portalStatus);
      const order = await scenario.order();
      expect(order.status).toBe("DRAFT");
      expect(order.history).toEqual([]);
    },
  );

  it("refuses a customer that no longer exists in the ERP", async () => {
    const scenario = await arrange({
      code: "F06-MISSING",
      erp: "missing",
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toEqual({
      allowed: false,
      reason: "CUSTOMER_NOT_ACTIVE",
      availableLimitCents: null,
      totalCents: 1_000,
      excessCents: 0,
      customerStatus: null,
    });
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
  });
});

describe("F06 / US-006 / RN-01 fresh receivables", () => {
  it("stores a receivable issued in the ERP since the last sync and counts it", async () => {
    const scenario = await arrange({
      code: "F06-NEW-TITLE",
      erp: "ATIVO",
      erpTitles: [
        { numero: 5001, valorCentavos: 800_000, status: "EM_ABERTO" },
      ],
      orderTotalCents: 300_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "CREDIT_LIMIT_EXCEEDED",
      availableLimitCents: 200_000,
    });
    expect(
      await db().receivable.findUnique({ where: { number: 5001 } }),
    ).toMatchObject({ customerCode: "F06-NEW-TITLE", status: "OPEN" });
  });

  it("stores a receivable paid in the ERP since the last sync and stops counting it", async () => {
    const scenario = await arrange({
      code: "F06-NOW-PAID",
      erp: "ATIVO",
      erpTitles: [{ numero: 5101, valorCentavos: 600_000, status: "PAGO" }],
      orderTotalCents: 500_000,
    });
    await storeErpReceivable("F06-NOW-PAID", 5101, "OPEN", STORED_UPDATED_AT);

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: true,
      availableLimitCents: 1_000_000,
    });
    expect(
      await db().receivable.findUnique({ where: { number: 5101 } }),
    ).toMatchObject({ status: "PAID" });
  });
});

/** Stores an unpaid receivable loaded from the legacy spreadsheets. */
async function storeSpreadsheetReceivable(
  customerCode: string,
  number: number,
  amountCents: number,
) {
  await db().receivable.create({
    data: {
      number,
      customerCode,
      installment: "1/1",
      amountCents,
      issuedAt: new Date("2026-08-01T03:00:00.000Z"),
      dueAt: new Date("2026-12-01T03:00:00.000Z"),
      status: "OPEN",
      source: "SPREADSHEET",
    },
  });
}

describe("F11 / US-011 / F06 / RN-01 / RN-09 spreadsheet receivables do not count", () => {
  it("allows an order that fits only without the spreadsheet receivables", async () => {
    const scenario = await arrange({
      code: "F11-SHEET-ALLOW",
      erp: "ATIVO",
      creditLimitCents: 5_000_000,
      erpTitles: [
        { numero: 6101, valorCentavos: 1_000_000, status: "EM_ABERTO" },
      ],
      orderTotalCents: 3_500_000,
    });
    await storeSpreadsheetReceivable("F11-SHEET-ALLOW", 6102, 2_000_000);

    await expect(scenario.check()).resolves.toEqual({
      allowed: true,
      reason: null,
      availableLimitCents: 4_000_000,
      totalCents: 3_500_000,
      excessCents: 0,
      customerStatus: "ACTIVE",
    });
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
  });

  it("blocks an order above the ERP-only limit with the excess from it", async () => {
    const scenario = await arrange({
      code: "F11-SHEET-BLOCK",
      erp: "ATIVO",
      creditLimitCents: 5_000_000,
      erpTitles: [
        { numero: 6201, valorCentavos: 1_000_000, status: "EM_ABERTO" },
      ],
      orderTotalCents: 4_500_000,
    });
    await storeSpreadsheetReceivable("F11-SHEET-BLOCK", 6202, 2_000_000);

    await expect(scenario.check()).resolves.toEqual({
      allowed: false,
      reason: "CREDIT_LIMIT_EXCEEDED",
      availableLimitCents: 4_000_000,
      totalCents: 4_500_000,
      excessCents: 500_000,
      customerStatus: "ACTIVE",
    });
    const order = await scenario.order();
    expect(order.status).toBe("CREDIT_BLOCKED");
    expect(order.history).toEqual([
      expect.objectContaining({
        from: "DRAFT",
        to: "CREDIT_BLOCKED",
        userId: sellerId,
        at: NOW,
      }),
    ]);
  });
});

describe("F06 / US-006 ERP unavailable", () => {
  it("returns ERP_UNAVAILABLE after every retry and changes nothing", async () => {
    const scenario = await arrange({
      code: "F06-DOWN",
      storedStatus: "ACTIVE",
      erp: "down",
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "ERP_UNAVAILABLE",
      availableLimitCents: null,
      customerStatus: null,
    });
    // One call plus the client's three retries.
    expect(scenario.erpFetch).toHaveBeenCalledTimes(4);
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
    expect((await scenario.customer()).erpUpdatedAt).toEqual(STORED_UPDATED_AT);
  });

  it("returns ERP_UNAVAILABLE when a receivable does not match the ERP contract", async () => {
    const scenario = await arrange({
      code: "F06-INVALID",
      erp: "ATIVO",
      erpTitles: [
        { numero: 7001, valorCentavos: 100_000, status: "EM_ABERTO" },
        { numero: 7002, valorCentavos: "not-cents", status: "EM_ABERTO" },
      ],
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "ERP_UNAVAILABLE",
    });
    expect((await scenario.order()).status).toBe("DRAFT");
  });
});

describe("F06 / US-006 ERP limits and invalid data", () => {
  it("returns ERP_UNAVAILABLE when the ERP daily limit is reached", async () => {
    const scenario = await arrange({
      code: "F06-DAILY-LIMIT",
      erp: "daily-limit",
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "ERP_UNAVAILABLE",
    });
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
  });

  it("returns ERP_UNAVAILABLE when the ERP customer does not match its contract", async () => {
    const scenario = await arrange({
      code: "F06-INVALID-CUSTOMER",
      erp: "invalid-customer",
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "ERP_UNAVAILABLE",
    });
    expect((await scenario.order()).status).toBe("DRAFT");
  });
});

describe("F06 / US-006 receivables of another customer", () => {
  it("returns ERP_UNAVAILABLE and stores nothing when the ERP answers with another customer's receivable", async () => {
    await storeCustomer("F06-OTHER-OWNER");
    const scenario = await arrange({
      code: "F06-FOREIGN-TITLE",
      erp: "ATIVO",
      erpTitles: [
        { numero: 9001, valorCentavos: 100_000, status: "EM_ABERTO" },
        {
          numero: 9002,
          valorCentavos: 100_000,
          status: "EM_ABERTO",
          cliente: "F06-OTHER-OWNER",
        },
      ],
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "ERP_UNAVAILABLE",
      availableLimitCents: null,
      customerStatus: null,
    });
    expect(await scenario.customer()).toMatchObject({
      status: "ACTIVE",
      erpUpdatedAt: STORED_UPDATED_AT,
    });
    expect(
      await db().receivable.count({ where: { number: { in: [9001, 9002] } } }),
    ).toBe(0);
    const order = await scenario.order();
    expect(order.status).toBe("DRAFT");
    expect(order.history).toEqual([]);
  });
});

describe("F06 / US-006 newer stored ERP data wins", () => {
  it("decides with a customer status stored with a newer ERP update than the ERP answer", async () => {
    const scenario = await arrange({
      code: "F06-NEWER-STATUS",
      storedStatus: "BLOCKED",
      storedErpUpdatedAt: NEWER_THAN_ERP,
      erp: "ATIVO",
      orderTotalCents: 1_000,
    });

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: false,
      reason: "CUSTOMER_NOT_ACTIVE",
      customerStatus: "BLOCKED",
    });
    expect(await scenario.customer()).toMatchObject({
      status: "BLOCKED",
      erpUpdatedAt: NEWER_THAN_ERP,
    });
  });

  it("keeps a receivable stored as paid with a newer ERP update out of the limit", async () => {
    const scenario = await arrange({
      code: "F06-NEWER-PAID",
      erp: "ATIVO",
      erpTitles: [
        { numero: 5201, valorCentavos: 600_000, status: "EM_ABERTO" },
      ],
      orderTotalCents: 500_000,
    });
    await storeErpReceivable("F06-NEWER-PAID", 5201, "PAID", NEWER_THAN_ERP);

    await expect(scenario.check()).resolves.toMatchObject({
      allowed: true,
      availableLimitCents: 1_000_000,
    });
    expect(
      await db().receivable.findUnique({ where: { number: 5201 } }),
    ).toMatchObject({ status: "PAID", erpUpdatedAt: NEWER_THAN_ERP });
  });
});

describe("F06 / US-006 orders outside DRAFT", () => {
  it.each(["CREDIT_BLOCKED", "AWAITING_FINANCE"] as const)(
    "rejects a %s order as a caller error without calling the ERP",
    async (status) => {
      const scenario = await arrange({
        code: `F06-NOT-DRAFT-${status}`,
        erp: "ATIVO",
        erpTitles: unpaidOf7500(8000),
        orderTotalCents: 300_000,
        orderStatus: status,
      });

      await expect(scenario.check()).rejects.toMatchObject({
        name: "OrderNotDraftError",
        orderId: scenario.orderId,
        status,
      });
      expect(scenario.erpFetch).not.toHaveBeenCalled();
      const order = await scenario.order();
      expect(order.status).toBe(status);
      expect(order.history).toEqual([]);
    },
  );
});

describe("F06 / US-006 caller errors", () => {
  it("rejects an unknown order without calling the ERP", async () => {
    const erpFetch = vi.fn<typeof fetch>();
    const checkOrderCredit = createAppOrderCreditCheck({
      database: db(),
      erp: createErpClient({
        baseUrl: ERP_BASE_URL,
        apiKey: "test-erp-key",
        fetch: erpFetch,
      }),
      now: () => NOW,
    });

    await expect(checkOrderCredit(999_999, sellerId)).rejects.toBeInstanceOf(
      OrderNotFoundError,
    );
    expect(erpFetch).not.toHaveBeenCalled();
  });
});
