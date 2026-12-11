import { createHash } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  recorded,
  recordedAnthropic,
  withAnswerText,
} from "../../tests/support/anthropic-fixtures.js";
import type { RecordedResponse } from "../../tests/support/anthropic-fixtures.js";
import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import {
  fictionalOrderLinesPdf,
  fictionalPdf,
} from "../../tests/support/fictional-pdf.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import { createApp } from "./create-app.js";

// F19 (US-019, task #18) end to end in PostgreSQL: the order PDF becomes a
// proposal checked against the catalog and the credit rules, and the seller's
// confirmation becomes a draft order. Only the Anthropic HTTP is simulated;
// the extraction answers are derived from a recorded response with fictional
// data (the real call is the manual test of task 5.2).

const AT = new Date("2026-12-07T12:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: Database | undefined;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

const actors = {
  seller: { role: "SELLER", sellerCode: "V01" },
  otherSeller: { role: "SELLER", sellerCode: "V02" },
  manager: { role: "MANAGER", sellerCode: null },
  finance: { role: "FINANCE", sellerCode: null },
} as const;
type Actor = keyof typeof actors;
const ids: Record<Actor, number> = {
  seller: 0,
  otherSeller: 0,
  manager: 0,
  finance: 0,
};
const token = (actor: Actor) => `f19-session-${actor}`;

/** Fictional customers: CLI-001 good, CLI-002 blocked and late, CLI-009 another portfolio. */
const CNPJ = {
  good: "11.222.333/0001-81",
  late: "22.333.444/0001-92",
  foreign: "44.555.666/0001-99",
};

/** A recorded answer of the F18 classification, with its text replaced. */
function recordedAnswer(): RecordedResponse {
  const [answer] = recorded("triage-order");
  if (!answer) throw new Error("The triage-order fixture has no response");
  return answer;
}

function classification(
  cnpj: string | null,
  type: "ORDER" | "CONTRACT" = "ORDER",
): RecordedResponse {
  return withAnswerText(
    recordedAnswer(),
    JSON.stringify({
      readable: true,
      summary: "Pedido de compra com itens de material elétrico.",
      notes: [],
      type,
      typeReason: "O documento se intitula pedido de compra e lista itens.",
      cnpjs: cnpj ? [cnpj] : [],
      customerName: cnpj ? "Cliente Ficticio" : null,
    }),
  );
}

interface Line {
  description: string;
  printedCode: string | null;
  quantity: number | null;
  unit: string;
  printedPriceCents: number | null;
  source: { page: number; text: string };
}

const line = (
  description: string,
  quantity: number | null,
  unit: string,
  extra: Partial<Line> = {},
): Line => ({
  description,
  printedCode: null,
  quantity,
  unit,
  printedPriceCents: null,
  source: {
    page: 1,
    text: `${String(quantity)} ${unit} ${description}`,
  },
  ...extra,
});

/** F20 #19: a contract now gets its terms read; these tests need none. */
const nothingRead = { value: "", page: 0, text: "" };
const emptyContractAnswer = () =>
  withAnswerText(
    recordedAnswer(),
    JSON.stringify({
      number: nothingRead,
      startDate: nothingRead,
      endDate: nothingRead,
      termMonths: nothingRead,
      noticeDays: nothingRead,
      autoRenewal: nothingRead,
      paymentTermDays: nothingRead,
      minimumMonthlyVolume: nothingRead,
      amendments: [],
    }),
  );

const extraction = (lines: Line[]) =>
  withAnswerText(recordedAnswer(), JSON.stringify({ lines }));

/** Eight catalog items, by code or by a unique description. */
const eightItems = [
  line("Cabo flexivel 2,5 mm", 3, "RL", { printedCode: "P0101" }),
  line("Eletroduto corrugado 3/4", 2, "RL", { printedCode: "P0201" }),
  line("Disjuntor bipolar 32 A", 4, "UN", { printedCode: "P0301" }),
  line("Interruptor simples", 10, "UN", { printedCode: "P0501" }),
  line("Tomada dupla 20 A", 12, "UN", { printedCode: "P0502" }),
  line("Fita isolante 19 mm", 20, "UN", { printedCode: "P0503" }),
  line("Lampada LED 9 W", 50, "UN", { printedCode: "P0504" }),
  line("Quadro de distribuicao 12", 1, "UN", { printedCode: "P0505" }),
];

/** Metres, an unknown item, a repeated product, and a different printed price. */
const mixedItems = [
  line("cabo flexível", 200, "m", {
    source: { page: 1, text: "200 m de cabo flexível" },
  }),
  line("Parafuso de titanio sob medida", 5, "UN"),
  line("Disjuntor bipolar 32 A", 2, "UN", {
    printedCode: "P0301",
    printedPriceCents: 3_900,
  }),
  line("Interruptor simples", 1, "UN", { printedCode: "P0501" }),
  line("Disjuntor bipolar 32 A", 3, "UN", { printedCode: "P0301" }),
];

const pdf = (title: string) =>
  fictionalPdf([[`PEDIDO DE COMPRA ${title}`, "Itens conforme a lista"]]);

async function seed() {
  for (const [key, claims] of Object.entries(actors))
    ids[key as Actor] = (
      await db().user.create({
        data: {
          name: `F19 ${key}`,
          email: `${key}@f19-order-pdf.test`,
          passwordHash: "test-hash",
          ...claims,
        },
      })
    ).id;
  const customers = [
    ["CLI-001", CNPJ.good, "V01", "ACTIVE", 10_000_000],
    ["CLI-002", CNPJ.late, "V01", "BLOCKED", 50_000],
    ["CLI-009", CNPJ.foreign, "V02", "BLOCKED", 50_000],
  ] as const;
  for (const [code, cnpj, sellerCode, status, limit] of customers)
    await db().customer.create({
      data: {
        code,
        legalName: `Cliente Ficticio ${code}`,
        cnpj: cnpj.replace(/\D/g, ""),
        city: "Recife",
        state: "PE",
        segment: "Construction",
        creditLimitCents: limit,
        sellerCode,
        registeredAt: new Date("2021-12-20T03:00:00.000Z"),
        status,
        erpUpdatedAt: AT,
      },
    });
  for (const [number, code] of [
    [9001, "CLI-002"],
    [9002, "CLI-009"],
  ] as const)
    await db().receivable.create({
      data: {
        number,
        customerCode: code,
        installment: "1/1",
        amountCents: 150_000,
        issuedAt: new Date("2026-10-05T03:00:00.000Z"),
        dueAt: new Date("2026-11-05T03:00:00.000Z"),
        status: "OVERDUE",
      },
    });
  const products = [
    ["P0101", "Cabo flexivel 2,5 mm azul rolo 100 m", "RL", 18_990, true],
    ["P0201", "Eletroduto corrugado 3/4 rolo 50 m", "RL", 7_450, true],
    ["P0301", "Disjuntor bipolar 32 A", "UN", 4_200, true],
    ["P0401", "Tomada antiga 10 A", "UN", 900, false],
    ["P0501", "Interruptor simples", "UN", 1_250, true],
    ["P0502", "Tomada dupla 20 A", "UN", 1_890, true],
    ["P0503", "Fita isolante 19 mm", "UN", 690, true],
    ["P0504", "Lampada LED 9 W", "UN", 1_190, true],
    ["P0505", "Quadro de distribuicao 12 disjuntores", "UN", 15_900, true],
  ] as const;
  for (const [code, description, unit, price, active] of products)
    await db().product.create({
      data: {
        code,
        description,
        category: "Eletrica",
        unit,
        listPriceCents: price,
        active,
        erpUpdatedAt: AT,
      },
    });
  // Fifty-one extra products, for the 50-item limit.
  await db().product.createMany({
    data: Array.from({ length: 51 }, (_, index) => ({
      code: `PX${String(index).padStart(3, "0")}`,
      description: `Item avulso ficticio ${String(index)}`,
      category: "Eletrica",
      unit: "UN",
      listPriceCents: 100,
      active: true,
      erpUpdatedAt: AT,
    })),
  });
}

function setup(responses: RecordedResponse[]) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors))
    sessions.set(
      createHash("sha256")
        .update(token(actor as Actor))
        .digest("hex"),
      {
        id: ids[actor as Actor],
        lastSeenAt: AT,
        revokedAt: null,
        user: {
          id: ids[actor as Actor],
          name: `F19 ${actor}`,
          email: `${actor}@f19-order-pdf.test`,
          passwordHash: "unused",
          active: true,
          ...claims,
        },
      },
    );
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };
  const anthropic = recordedAnthropic(responses);
  const pending: (() => Promise<void>)[] = [];
  const app = createApp({
    database: db(),
    environment: {
      ...customerTestEnvironment(postgres?.url),
      ANTHROPIC_API_KEY: "test-anthropic-key-f19",
      AI_BUDGET_USD: 1,
    },
    authRepository,
    erp: {
      getCustomer: () => Promise.reject(new Error("No ERP call expected")),
      listReceivables: () => Promise.reject(new Error("No ERP call expected")),
    },
    aiFetch: anthropic.fetch,
    scheduleAgentRun: (run) => pending.push(run),
    now: () => AT,
  });
  const as = (actor: Actor) => {
    const auth = (test: request.Test) =>
      test.set("Authorization", `Bearer ${token(actor)}`);
    return {
      get: (path: string) => auth(request(app).get(path)),
      post: (path: string, body: object) =>
        auth(request(app).post(path)).send(body),
      upload: (content: Buffer) =>
        auth(request(app).post("/documents")).attach("file", content, {
          filename: "pedido.pdf",
          contentType: "application/pdf",
        }),
    };
  };
  /** Uploads one PDF and runs its triage; returns the document id. */
  const triage = async (actor: Actor, content = pdf("F19")) => {
    const created = await as(actor).upload(content).expect(201);
    for (let task = pending.shift(); task; task = pending.shift()) await task();
    return created.body.id as number;
  };
  return { as, anthropic, triage };
}

/** The order a document was confirmed into (PM, 2026-12-08), or null. */
const orderOfDocument = async (documentId: number) =>
  (
    await db().$queryRawUnsafe<{ orderId: number | null }[]>(
      'SELECT "orderId" FROM "Document" WHERE id = $1',
      documentId,
    )
  )[0]?.orderId;

const orderCount = () => db().order.count();

beforeAll(async () => {
  postgres = await startPostgres("f19_order_pdf");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  await seed();
});

beforeEach(async () => {
  await db().orderItem.deleteMany();
  await db().orderStatusHistory.deleteMany();
  await db().order.deleteMany();
  await db().agentStep.deleteMany();
  await db().agentRun.deleteMany();
  await db().document.deleteMany();
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F19 / US-019 extraction of an order document", () => {
  it("proposes the 8 catalog items with quantity and excerpt, in one extraction call of 2,048 tokens", async () => {
    const { as, anthropic, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("DONE");
    expect(body.proposal.customerCode).toBe("CLI-001");
    expect(body.proposal.items).toHaveLength(8);
    for (const [index, item] of (
      body.proposal.items as Record<string, unknown>[]
    ).entries())
      expect(item).toMatchObject({
        productCode: eightItems[index]?.printedCode,
        quantity: eightItems[index]?.quantity,
        source: eightItems[index]?.source,
        needsReview: false,
      });
    expect(anthropic.requests).toHaveLength(2);
    expect(anthropic.requests[1]).toMatchObject({ max_tokens: 2048 });
    expect(anthropic.requests[1]?.tools ?? []).toEqual([]);
    const steps = (
      body.runs[0].steps as { tool: string | null; kind: string }[]
    ).map((step) => step.tool ?? step.kind);
    expect(steps).toContain("product_lookup_code");
    expect(steps.at(-1)).toBe("CONCLUSION");
  });

  it("converts metres to rolls, marks an unknown item, groups a repeated product, and flags a different price", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(mixedItems),
    ]);

    const id = await triage("seller");

    const { proposal } = (await as("seller").get(`/documents/${String(id)}`))
      .body;
    const cable = proposal.items.find(
      (item: { productCode: string | null }) => item.productCode === "P0101",
    );
    expect(cable).toMatchObject({
      quantity: 2,
      unit: "RL",
      source: { text: "200 m de cabo flexível" },
      needsReview: false,
    });
    expect(
      proposal.items.find(
        (item: { description: string }) =>
          item.description === "Parafuso de titanio sob medida",
      ),
    ).toMatchObject({ productCode: null, quantity: null, needsReview: true });
    const codes = proposal.items.map(
      (item: { productCode: string | null }) => item.productCode,
    );
    expect(codes.indexOf("P0301") + 1).toBe(codes.lastIndexOf("P0301"));
    const kinds = proposal.alerts.map((alert: { kind: string }) => alert.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(["DUPLICATE_PRODUCT", "PRICE_DIFFERS"]),
    );
    // ERP prices: 2 rolls of cable, 5 breakers, 1 switch.
    expect(proposal.totalCents).toBe(2 * 18_990 + 5 * 4_200 + 1_250);
  });

  it("shows the three customer alerts for a blocked customer with overdue receivables over the limit", async () => {
    const { as, triage } = setup([
      classification(CNPJ.late),
      extraction(eightItems),
    ]);

    const id = await triage("seller");

    const { proposal } = (await as("seller").get(`/documents/${String(id)}`))
      .body;
    expect(
      proposal.alerts.map((alert: { kind: string }) => alert.kind),
    ).toEqual(
      expect.arrayContaining([
        "CUSTOMER_NOT_ACTIVE",
        "OVERDUE_RECEIVABLES",
        "CREDIT_LIMIT_EXCEEDED",
      ]),
    );
  });

  it("shows no customer alert to a seller when the customer belongs to another portfolio", async () => {
    const { as, triage } = setup([
      classification(CNPJ.foreign),
      extraction(eightItems),
    ]);

    const id = await triage("seller");

    const { proposal } = (await as("seller").get(`/documents/${String(id)}`))
      .body;
    expect(
      proposal.alerts.map((alert: { kind: string }) => alert.kind),
    ).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/CUSTOMER|CREDIT|OVERDUE/),
      ]),
    );
  });

  it("makes no order extraction and has no order proposal for a contract", async () => {
    const { as, anthropic, triage } = setup([
      ...recorded("triage-scanned-contract"),
      emptyContractAnswer(),
    ]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.type).toBe("CONTRACT");
    expect(body.proposal).toBeNull();
    // F20 #19 reads the contract's terms instead of order lines.
    expect(anthropic.requests[1]?.system).not.toEqual(
      anthropic.requests[0]?.system,
    );
    expect(JSON.stringify(anthropic.requests[1]?.system)).not.toContain(
      "purchase orders",
    );
  });

  it("ends FAILED with no proposal when the extraction answer is invalid twice", async () => {
    const invalid = withAnswerText(recordedAnswer(), '{"lines": "nenhuma"}');
    const { as, triage } = setup([classification(CNPJ.good), invalid, invalid]);

    const id = await triage("seller");

    const { body } = await as("seller").get(`/documents/${String(id)}`);
    expect(body.status).toBe("FAILED");
    expect(body.proposal).toBeNull();
  });
});

describe("F19 / US-019 a real extraction answer", () => {
  it("links, converts, groups, and prices the lines the model read from a fictional order", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      ...recorded("extraction-order-lines"),
    ]);

    const id = await triage("seller", fictionalOrderLinesPdf());

    const { proposal } = (await as("seller").get(`/documents/${String(id)}`))
      .body;
    expect(
      proposal.items.map(
        (item: { productCode: string | null; quantity: number | null }) => [
          item.productCode,
          item.quantity,
        ],
      ),
    ).toEqual([
      ["P0301", 2],
      ["P0301", 3],
      ["P0101", 2],
      ["P0501", 10],
      [null, null],
    ]);
    expect(
      proposal.alerts.map((alert: { kind: string }) => alert.kind).sort(),
    ).toEqual(["DUPLICATE_PRODUCT", "PRICE_DIFFERS", "PRICE_DIFFERS"]);
    expect(proposal.totalCents).toBe(5 * 4_200 + 2 * 18_990 + 10 * 1_250);
  });
});

describe("F19 / US-019 confirming the proposal into a draft order", () => {
  const confirmBody = (
    items: { productCode: string | null; quantity: number | null }[],
  ) => ({
    items,
  });

  it("creates a DRAFT order with source PDF, list prices, and the document linked, without the ERP", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const id = await triage("seller");

    const { body } = await as("seller")
      .post(
        `/documents/${String(id)}/order-draft`,
        confirmBody([
          { productCode: "P0101", quantity: 3 },
          { productCode: "P0301", quantity: 4 },
        ]),
      )
      .expect(200);

    expect(body.completedExisting).toBe(false);
    expect(body.order).toMatchObject({
      status: "DRAFT",
      source: "PDF",
      customerCode: "CLI-001",
      totalCents: 3 * 18_990 + 4 * 4_200,
    });
    expect(await orderOfDocument(id)).toBe(body.order.id);
    const stored = await db().order.findUniqueOrThrow({
      where: { id: body.order.id as number },
    });
    expect(stored.erpOrderNumber).toBeNull();
    expect(stored.submissionKey).toBeNull();
  });

  it("completes the seller's existing draft, summing quantities and keeping its source", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const draft = await as("seller")
      .post("/orders", { customerCode: "CLI-001" })
      .expect(201);
    const orderId = draft.body.id as number;
    await as("seller")
      .post(`/orders/${String(orderId)}/items`, {
        productCode: "P0301",
        quantity: 1,
      })
      .expect(200);
    const id = await triage("seller");

    const { body } = await as("seller")
      .post(
        `/documents/${String(id)}/order-draft`,
        confirmBody([{ productCode: "P0301", quantity: 4 }]),
      )
      .expect(200);

    expect(body.completedExisting).toBe(true);
    expect(body.order).toMatchObject({ id: orderId, source: "PORTAL" });
    expect(body.order.items).toEqual([
      expect.objectContaining({ productCode: "P0301", quantity: 5 }),
    ]);
    expect(await orderOfDocument(id)).toBe(orderId);
  });

  it("lets the manager confirm a seller's document into the manager's own draft", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const id = await triage("seller");

    const { body } = await as("manager")
      .post(
        `/documents/${String(id)}/order-draft`,
        confirmBody([{ productCode: "P0301", quantity: 1 }]),
      )
      .expect(200);

    const stored = await db().order.findUniqueOrThrow({
      where: { id: body.order.id as number },
    });
    expect(stored.sellerUserId).toBe(ids.manager);
    expect(await orderOfDocument(id)).toBe(stored.id);
  });

  it("sums the lines of one product", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(mixedItems),
    ]);
    const id = await triage("seller");

    const { body } = await as("seller")
      .post(
        `/documents/${String(id)}/order-draft`,
        confirmBody([
          { productCode: "P0301", quantity: 2 },
          { productCode: "P0301", quantity: 3 },
        ]),
      )
      .expect(200);

    expect(body.order.items).toEqual([
      expect.objectContaining({ productCode: "P0301", quantity: 5 }),
    ]);
  });

  it.each([
    ["an item still for review", [{ productCode: null, quantity: 2 }]],
    ["a quantity of zero", [{ productCode: "P0301", quantity: 0 }]],
    ["a fractional quantity", [{ productCode: "P0301", quantity: 2.5 }]],
    ["an inactive product", [{ productCode: "P0401", quantity: 1 }]],
    [
      "more than 50 products",
      Array.from({ length: 51 }, (_, index) => ({
        productCode: `PX${String(index).padStart(3, "0")}`,
        quantity: 1,
      })),
    ],
  ])("answers 422 to %s and changes no order", async (_label, items) => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const id = await triage("seller");

    await as("seller")
      .post(`/documents/${String(id)}/order-draft`, confirmBody(items))
      .expect(422);

    expect(await orderCount()).toBe(0);
  });

  it("answers 409 to a contract, a document without customer, and a second confirmation", async () => {
    const { as, triage } = setup([
      // A contract of the seller's own customer, so 409 is the first answer.
      classification(CNPJ.good, "CONTRACT"),
      emptyContractAnswer(),
      classification(null),
      extraction(eightItems),
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const contract = await triage("seller");
    const withoutCustomer = await triage("seller");
    const order = await triage("seller");
    const items = confirmBody([{ productCode: "P0301", quantity: 1 }]);

    await as("seller")
      .post(`/documents/${String(contract)}/order-draft`, items)
      .expect(409);
    await as("seller")
      .post(`/documents/${String(withoutCustomer)}/order-draft`, items)
      .expect(409);
    await as("seller")
      .post(`/documents/${String(order)}/order-draft`, items)
      .expect(200);
    await as("seller")
      .post(`/documents/${String(order)}/order-draft`, items)
      .expect(409);

    expect(await orderCount()).toBe(1);
  });

  it("never confirms a PDF twice, even after another PDF completed the same draft", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const first = await triage("seller", pdf("A"));
    const second = await triage("seller", pdf("B"));

    const fromFirst = await as("seller")
      .post(
        `/documents/${String(first)}/order-draft`,
        confirmBody([{ productCode: "P0101", quantity: 3 }]),
      )
      .expect(200);
    const fromSecond = await as("seller")
      .post(
        `/documents/${String(second)}/order-draft`,
        confirmBody([
          { productCode: "P0301", quantity: 4 },
          { productCode: "P0101", quantity: 1 },
        ]),
      )
      .expect(200);
    await as("seller")
      .post(
        `/documents/${String(first)}/order-draft`,
        confirmBody([{ productCode: "P0101", quantity: 3 }]),
      )
      .expect(409);

    const orderId = fromFirst.body.order.id as number;
    expect(fromSecond.body).toMatchObject({
      completedExisting: true,
      order: { id: orderId },
    });
    // Each line points to the PDF that brought its product into the draft.
    expect(fromSecond.body.order.items).toEqual([
      expect.objectContaining({
        productCode: "P0101",
        quantity: 4,
        documentId: first,
      }),
      expect.objectContaining({
        productCode: "P0301",
        quantity: 4,
        documentId: second,
      }),
    ]);
    const items = await db().orderItem.findMany({
      where: { orderId },
      orderBy: { productCode: "asc" },
    });
    expect(items.map((item) => [item.productCode, item.quantity])).toEqual([
      ["P0101", 4],
      ["P0301", 4],
    ]);
    expect(await orderOfDocument(first)).toBe(orderId);
    expect(await orderOfDocument(second)).toBe(orderId);
    const { body } = await as("seller").get(`/documents/${String(first)}`);
    expect(body).toMatchObject({
      orderId,
      orderConfirmedBy: { id: ids.seller },
      orderConfirmedAt: AT.toISOString(),
    });
  });

  it("lets only one of two simultaneous confirmations of a PDF through", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const id = await triage("seller");
    const items = confirmBody([{ productCode: "P0301", quantity: 2 }]);

    const answers = await Promise.all([
      as("seller").post(`/documents/${String(id)}/order-draft`, items),
      as("seller").post(`/documents/${String(id)}/order-draft`, items),
    ]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(await orderCount()).toBe(1);
    const lines = await db().orderItem.findMany();
    expect(lines.map((item) => item.quantity)).toEqual([2]);
  });

  it("keeps a PDF confirmed after its draft is discarded (PM, 2026-12-08)", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
    ]);
    const id = await triage("seller");
    const items = confirmBody([{ productCode: "P0301", quantity: 2 }]);
    const { body } = await as("seller")
      .post(`/documents/${String(id)}/order-draft`, items)
      .expect(200);

    // No route discards a draft yet; this is what a discard would leave.
    const orderId = body.order.id as number;
    await db().orderItem.deleteMany({ where: { orderId } });
    await db().orderStatusHistory.deleteMany({ where: { orderId } });
    await db().order.delete({ where: { id: orderId } });

    await as("seller")
      .post(`/documents/${String(id)}/order-draft`, items)
      .expect(409);
    expect(await orderCount()).toBe(0);
    const detail = await as("seller").get(`/documents/${String(id)}`);
    expect(detail.body).toMatchObject({
      orderId: null,
      orderConfirmedAt: AT.toISOString(),
    });
  });

  it("answers 404 for another seller's document and for a customer of another portfolio", async () => {
    const { as, triage } = setup([
      classification(CNPJ.good),
      extraction(eightItems),
      classification(CNPJ.foreign),
      extraction(eightItems),
    ]);
    const othersDocument = await triage("otherSeller");
    const foreignCustomer = await triage("seller");
    const items = confirmBody([{ productCode: "P0301", quantity: 1 }]);

    await as("seller")
      .post(`/documents/${String(othersDocument)}/order-draft`, items)
      .expect(404);
    await as("seller")
      .post(`/documents/${String(foreignCustomer)}/order-draft`, items)
      .expect(404);

    expect(await orderCount()).toBe(0);
  });

  it("answers 403 to finance", async () => {
    const { as } = setup([]);

    await as("finance")
      .post(
        "/documents/1/order-draft",
        confirmBody([{ productCode: "P0301", quantity: 1 }]),
      )
      .expect(403);
  });
});

describe("F25 / US-025 / RN-05 / RN-13 order proposal price contract", () => {
  const breakerCode = "P0301";
  const pricedBreaker = line("Disjuntor bipolar 32 A", 2, "UN", {
    printedCode: breakerCode,
    printedPriceCents: 3_900,
  });

  async function repriceBreaker(listPriceCents: number) {
    await db().product.update({
      where: { code: breakerCode },
      data: { listPriceCents },
    });
  }

  it("reads the latest synced prices while preserving the existing proposal fields", async () => {
    const { as, anthropic, triage } = setup([
      classification(CNPJ.good),
      extraction([pricedBreaker]),
    ]);
    const id = await triage("seller");
    const path = `/documents/${String(id)}`;

    const first = await as("seller").get(path).expect(200);
    let second;
    try {
      await repriceBreaker(4_500);
      second = await as("seller").get(path).expect(200);
    } finally {
      await repriceBreaker(4_200);
    }

    const existingItem = {
      productCode: breakerCode,
      description: pricedBreaker.description,
      quantity: 2,
      unit: "UN",
      printedPriceCents: 3_900,
      source: pricedBreaker.source,
      needsReview: false,
      reviewReason: null,
    };
    expect(anthropic.requests).toHaveLength(2);
    for (const [proposal, price] of [
      [first.body.proposal, 4_200],
      [second.body.proposal, 4_500],
    ] as const) {
      expect(proposal).toMatchObject({
        customerCode: "CLI-001",
        totalCents: 2 * price,
        items: [existingItem],
        alerts: [{ kind: "PRICE_DIFFERS", productCode: breakerCode }],
      });
      expect.soft(proposal).toMatchObject({
        printedTotalCents: 7_800,
        items: [
          {
            printedUnit: "UN",
            printedPriceInErpUnitCents: 3_900,
            metresPerRoll: null,
            erpPriceCents: price,
            priceDifferenceCents: 3_900 - price,
          },
        ],
      });
    }
  });

  it("prices the draft at confirmation time after the proposal was read", async () => {
    const { as, anthropic, triage } = setup([
      classification(CNPJ.good),
      extraction([pricedBreaker]),
    ]);
    const id = await triage("seller");
    const path = `/documents/${String(id)}`;

    const detail = await as("seller").get(path).expect(200);
    expect(detail.body.proposal.totalCents).toBe(8_400);
    try {
      await repriceBreaker(4_800);
      const { body } = await as("seller")
        .post(`${path}/order-draft`, {
          items: [{ productCode: breakerCode, quantity: 2 }],
        })
        .expect(200);

      expect(body.completedExisting).toBe(false);
      expect(body.order).toMatchObject({
        status: "DRAFT",
        source: "PDF",
        totalCents: 9_600,
        items: [
          { productCode: breakerCode, quantity: 2, unitPriceCents: 4_800 },
        ],
      });
      expect(anthropic.requests).toHaveLength(2);
    } finally {
      await repriceBreaker(4_200);
    }
  });
});
