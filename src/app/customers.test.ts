import { createHash } from "node:crypto";
import { Writable } from "node:stream";

import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  customerTestEnvironment,
  customers,
  evaluationTime,
  receivables,
} from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type { CustomerRepository } from "../modules/customers/customers.repository.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const actors = {
  seller: { role: "SELLER", sellerCode: "V01" },
  manager: { role: "MANAGER", sellerCode: null },
  finance: { role: "FINANCE", sellerCode: null },
  admin: { role: "ADMIN", sellerCode: "V01" },
  unassigned: { role: "SELLER", sellerCode: null },
  blank: { role: "SELLER", sellerCode: " " },
  empty: { role: "SELLER", sellerCode: "V99" },
  expired: { role: "SELLER", sellerCode: "V01" },
  revoked: { role: "SELLER", sellerCode: "V01" },
} satisfies Record<string, { role: Role; sellerCode: string | null }>;

const ownItem = {
  code: customers.own.code,
  legalName: customers.own.legalName,
  cnpj: customers.own.cnpj,
  city: "Recife",
  state: "PE",
  sellerCode: "V01",
  status: "ACTIVE",
  availableLimitCents: 250_000,
};

const customerPath = (code: string) => `/customers/${encodeURIComponent(code)}`;
const token = (actor: string) => `customer-session-${actor}`;

function setup({
  customerRepository,
  readError,
  invalidOutput,
  log = false,
}: {
  customerRepository?: CustomerRepository;
  readError?: Error;
  invalidOutput?: boolean;
  log?: boolean;
} = {}) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors)) {
    const hash = createHash("sha256").update(token(actor)).digest("hex");
    sessions.set(hash, {
      id: 1,
      lastSeenAt:
        actor === "expired"
          ? new Date("2026-11-29T03:00:00Z")
          : evaluationTime(),
      revokedAt: actor === "revoked" ? evaluationTime() : null,
      user: {
        id: 1,
        name: "Customer tester",
        email: "customer-tester@example.test",
        passwordHash: "unused",
        active: true,
        ...claims,
      },
    });
  }

  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };

  // The app, authentication, credit and customer repository remain real.
  // Only their persistence boundary is substituted here.
  const records = Object.values(customers).map((customer) =>
    invalidOutput ? { ...customer, city: null } : customer,
  );
  const listed = vi.fn((args?: { where?: { sellerCode?: string } }) => {
    if (readError) return Promise.reject(readError);
    const seller = args?.where?.sellerCode;
    return Promise.resolve(
      records.filter(
        (customer) => seller === undefined || customer.sellerCode === seller,
      ),
    );
  });
  const found = vi.fn(({ where }: { where: { code: string } }) => {
    if (readError) return Promise.reject(readError);
    return Promise.resolve(
      records.find(({ code }) => code === where.code) ?? null,
    );
  });
  const titles = vi.fn(
    ({
      where,
    }: {
      where: {
        customerCode: string | { in: string[] };
        status?: { in: string[] };
      };
    }) => {
      const codes =
        typeof where.customerCode === "string"
          ? [where.customerCode]
          : where.customerCode.in;
      return Promise.resolve(
        Object.values(receivables).filter(
          ({ customerCode, status }) =>
            codes.includes(customerCode) &&
            (where.status?.in.includes(status) ?? true),
        ),
      );
    },
  );
  // Churn results of CLI-Á02 only, out of order on purpose (F27, US-004).
  const churnResults = [
    {
      customerCode: customers.other.code,
      calculatedAt: new Date("2026-11-24T09:00:00.000Z"),
      band: "MEDIUM",
      mainReason: "Queda de 40% nas compras",
    },
    {
      customerCode: customers.other.code,
      calculatedAt: new Date("2026-12-01T09:00:00.000Z"),
      band: "HIGH",
      mainReason: "Sem compras há 75 dias",
    },
  ];
  const latestChurn = vi.fn(({ where }: { where: { customerCode: string } }) =>
    Promise.resolve(
      churnResults
        .filter(({ customerCode }) => customerCode === where.customerCode)
        .sort((a, b) => b.calculatedAt.getTime() - a.calculatedAt.getTime())
        .map(({ band, mainReason, calculatedAt }) => ({
          band,
          mainReason,
          calculatedAt,
        }))[0] ?? null,
    ),
  );
  const delegates = {
    customer: { findMany: listed, findUnique: found },
    receivable: { findMany: titles },
    churnRisk: { findFirst: latestChurn },
    // No successful sync run: `lastUpdatedAt` is the customer's `syncedAt` (F03).
    syncRun: { findFirst: () => Promise.resolve(null) },
  };
  const database = {
    ...delegates,
    $transaction: (run: (tx: typeof delegates) => Promise<unknown>) =>
      run(delegates),
  } as unknown as Database;

  let logs = "";
  const logDestination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      logs += chunk.toString();
      callback();
    },
  });
  const app = createApp({
    database,
    authRepository,
    ...(customerRepository && { customerRepository }),
    now: evaluationTime,
    environment: {
      ...customerTestEnvironment(),
      LOG_LEVEL: log ? "info" : "silent",
    },
    logDestination,
  });
  return {
    get: (path: string, actor = "seller") =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token(actor)}`),
    raw: (path: string) => request(app).get(path),
    logs: () => logs,
    listed,
    found,
    titles,
  };
}

describe("F04 / US-004 / RN-08 customer access", () => {
  it.each(["/customers?q=", customerPath(customers.own.code)])(
    "rejects missing, malformed, unknown, expired and revoked sessions on %s",
    async (path) => {
      const { raw, get, listed, found } = setup();
      await raw(path)
        .expect(401)
        .expect("Content-Type", /application\/problem\+json/);
      await raw(path).set("Authorization", "Malformed token").expect(401);
      for (const actor of ["unknown", "expired", "revoked"]) {
        await get(path, actor).expect(401);
      }
      expect(listed).not.toHaveBeenCalled();
      expect(found).not.toHaveBeenCalled();
    },
  );

  it.each(["admin", "unassigned", "blank"])(
    "rejects the %s session",
    async (actor) => {
      const { get, listed, found } = setup();
      await get("/customers", actor)
        .expect(403)
        .expect("Content-Type", /application\/problem\+json/);
      await get(customerPath(customers.own.code), actor).expect(403);
      expect(listed).not.toHaveBeenCalled();
      expect(found).not.toHaveBeenCalled();
    },
  );

  it("uses the session instead of request role or seller claims", async () => {
    const { get } = setup();
    const response = await get("/customers?role=MANAGER&sellerCode=V02")
      .set("X-Role", "MANAGER")
      .set("X-Seller-Code", "V02")
      .expect(200);
    expect(
      response.body.items.map(
        (item: { sellerCode: string }) => item.sellerCode,
      ),
    ).toEqual(["V01", "V01", "V01"]);
  });

  it.each(["manager", "finance"])(
    "allows the %s role across portfolios",
    async (actor) => {
      const { get } = setup();
      const response = await get("/customers?q=arvore", actor).expect(200);
      expect(
        response.body.items.map((item: { code: string }) => item.code),
      ).toEqual([
        customers.own.code,
        customers.other.code,
        customers.blocked.code,
      ]);
      await get(customerPath(customers.other.code), actor).expect(200);
    },
  );
});

describe("F04 / US-004 / RN-01 / RN-08 / RN-13 customer search", () => {
  it("lists the entire authorized portfolio in order with exact item fields and distinct limits", async () => {
    const { get } = setup();
    const response = await get("/customers").expect(200);
    expect(response.body).toEqual({
      items: [
        ownItem,
        {
          ...ownItem,
          code: customers.blocked.code,
          cnpj: customers.blocked.cnpj,
          status: "BLOCKED",
          availableLimitCents: 1_000_000,
        },
        {
          ...ownItem,
          code: customers.inactive.code,
          legalName: customers.inactive.legalName,
          cnpj: customers.inactive.cnpj,
          status: "INACTIVE",
          availableLimitCents: 1_000_000,
        },
      ],
    });
  });

  it.each([
    ["  ARVORE eletrica  ", [customers.own.code, customers.blocked.code]],
    ["cli-a01", [customers.own.code]],
    ["01.234.567/0001-89", [customers.own.code]],
    ["01234567000189", [customers.own.code]],
    ["01.234.567", [customers.own.code]],
    ["01234567", [customers.own.code]],
    ["%", [customers.inactive.code]],
    ["_", [customers.inactive.code]],
    ["A01234567", []],
    ["01234567%", []],
    ["unmatched", []],
  ] as const)(
    "searches literally for %s within the portfolio",
    async (term, codes) => {
      const { get } = setup();
      const response = await get(
        `/customers?q=${encodeURIComponent(term)}`,
      ).expect(200);
      expect(
        response.body.items.map((item: { code: string }) => item.code),
      ).toEqual(codes);
    },
  );

  it.each(["?q=", "?q=%20%20", "?q=arvore&q=zenite"])(
    "rejects invalid query %s",
    async (query) => {
      const { get, listed } = setup();
      await get(`/customers${query}`)
        .expect(400)
        .expect("Content-Type", /application\/problem\+json/);
      expect(listed).not.toHaveBeenCalled();
    },
  );

  it("uses an empty items array for an empty portfolio", async () => {
    await setup().get("/customers", "empty").expect(200, { items: [] });
  });
});

describe("F04 / US-004 / RN-01 / RN-08 / RN-13 customer detail", () => {
  it("returns the exact details, separate subtotals, and ten Recife days overdue", async () => {
    const { get } = setup();
    await get(customerPath(customers.own.code)).expect(200, {
      ...ownItem,
      segment: "Electrical",
      registeredAt: "2024-01-12T03:00:00.000Z",
      creditLimitCents: 1_000_000,
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      overdueReceivables: [
        {
          number: 9001,
          installment: "1/2",
          amountCents: 250_000,
          dueAt: "2026-11-20T03:00:00.000Z",
          daysOverdue: 10,
        },
      ],
      lastUpdatedAt: "2026-11-30T12:00:00.000Z",
      churnRisk: null,
    });
  });

  it("carries the latest churn risk band, reason, and calculation time (F27, US-004)", async () => {
    const response = await setup()
      .get(customerPath(customers.other.code), "manager")
      .expect(200);
    expect(response.body.churnRisk).toEqual({
      band: "HIGH",
      mainReason: "Sem compras há 75 dias",
      calculatedAt: "2026-12-01T09:00:00.000Z",
    });
  });

  it("carries a null churn risk when the customer has no result (F27, US-004)", async () => {
    const response = await setup()
      .get(customerPath(customers.own.code))
      .expect(200);
    expect(response.body).toHaveProperty("churnRisk", null);
  });

  it.each([customers.blocked, customers.inactive])(
    "returns stored status $status",
    async ({ code, status }) => {
      const response = await setup().get(customerPath(code)).expect(200);
      expect(response.body.status).toBe(status);
    },
  );

  it("denies another portfolio before reading credit data", async () => {
    const { get, titles } = setup();
    const response = await get(customerPath(customers.other.code))
      .expect(403)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.text).not.toContain(customers.other.cnpj);
    expect(response.body).not.toHaveProperty("availableLimitCents");
    expect(titles).not.toHaveBeenCalled();
  });

  it.each(["missing", customers.own.code.toLowerCase()])(
    "returns 404 for unknown exact code %s",
    async (code) => {
      const { get, found, titles } = setup();
      await get(customerPath(code))
        .expect(404)
        .expect("Content-Type", /application\/problem\+json/);
      expect(found).toHaveBeenCalledWith(
        expect.objectContaining({ where: { code } }),
      );
      expect(titles).not.toHaveBeenCalled();
    },
  );

  it("rejects a whitespace-only code", async () => {
    await setup()
      .get(customerPath("  "))
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
  });
});

describe("F04 / US-004 customer review regressions", () => {
  const portalId = "A55D25A1-9D19-4352-AB3D-7E2935464AD2";
  const uuidV4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const searchTerm = "private-search-term";
  const code = customers.other.code;

  it.each([
    { kind: "valid", supplied: portalId },
    { kind: "invalid", supplied: "invalid-private-request-id" },
    { kind: "absent", supplied: undefined },
  ])(
    "correlates customer requests with a $kind portal ID",
    async ({ kind, supplied }) => {
      const { get, logs } = setup({ log: true });
      const search = get(`/customers?q=${customers.own.cnpj}`);
      const detail = get(`${customerPath(code)}?q=${searchTerm}`);
      if (supplied !== undefined) {
        search.set("x-request-id", supplied);
        detail.set("x-request-id", supplied);
      }

      const success = await search.expect(200);
      const denied = await detail.expect(403);
      const searchId = success.headers["x-request-id"];
      const detailId = denied.headers["x-request-id"];
      expect(searchId).toMatch(uuidV4);
      expect(detailId).toMatch(uuidV4);
      if (kind === "valid") {
        expect([searchId, detailId]).toEqual([supplied, supplied]);
      } else {
        expect(searchId).not.toBe(detailId);
      }
      expect(denied.body.instance).toBe(`urn:uuid:${detailId}`);

      const entries = logs()
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            req: { id: searchId, method: "GET", url: "/customers" },
            res: { statusCode: 200 },
          }),
          expect.objectContaining({
            req: { id: detailId, method: "GET", url: "/customers/:code" },
            res: { statusCode: 403 },
          }),
        ]),
      );
      for (const sensitive of [
        customers.own.cnpj,
        code,
        encodeURIComponent(code),
        searchTerm,
        token("seller"),
      ]) {
        expect(logs()).not.toContain(sensitive);
      }
      if (kind === "invalid" && supplied !== undefined) {
        expect(logs()).not.toContain(supplied);
        expect(denied.text).not.toContain(supplied);
      }
    },
  );

  it("uses the injected customer repository for RN-08 search and detail", async () => {
    const customer = { ...customers.own, code: "INJECTED-ONLY" };
    const list = vi.fn().mockResolvedValue([customer]);
    const findByCode = vi.fn().mockResolvedValue(customer);
    const listUnpaid = vi.fn().mockResolvedValue([]);
    const findLatestChurnRisk = vi.fn().mockResolvedValue(null);
    const findLastSyncTimes = vi
      .fn()
      .mockResolvedValue({ customers: null, receivables: null });
    const customerRepository: CustomerRepository = {
      readSnapshot: (read) =>
        read({
          list,
          findByCode,
          listUnpaid,
          findLastSyncTimes,
          findLatestChurnRisk,
        }),
    };
    const { get, listed, found, titles } = setup({ customerRepository });

    const search = await get("/customers?q=INJECTED-ONLY").expect(200);
    const detail = await get(customerPath(customer.code));
    expect(list).toHaveBeenCalledExactlyOnceWith("V01");
    expect(findByCode).toHaveBeenCalledExactlyOnceWith(customer.code);
    expect(search.body).toEqual({
      items: [
        {
          ...ownItem,
          code: customer.code,
          availableLimitCents: customer.creditLimitCents,
        },
      ],
    });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      code: customer.code,
      availableLimitCents: customer.creditLimitCents,
    });
    expect(listUnpaid.mock.calls).toEqual([
      [[customer.code]],
      [[customer.code]],
    ]);
    for (const delegate of [listed, found, titles]) {
      expect(delegate).not.toHaveBeenCalled();
    }
  });
});

describe("F04 / US-004 customer lookup privacy and OpenAPI", () => {
  it("correlates successful and denied lookups without logging customer data", async () => {
    const { get, logs } = setup({ log: true });
    const search = await get(`/customers?q=${customers.own.cnpj}`).expect(200);
    const denied = await get(customerPath(customers.other.code)).expect(403);
    for (const response of [search, denied]) {
      expect(logs()).toContain(String(response.headers["x-request-id"]));
      expect(logs()).toContain(`"statusCode":${response.status}`);
    }
    expect(logs()).not.toContain(customers.own.cnpj);
    expect(logs()).not.toContain(encodeURIComponent(customers.other.code));
    expect(logs()).not.toContain(customers.own.legalName);
    expect(logs()).not.toContain(token("seller"));
    expect(denied.text).not.toContain(encodeURIComponent(customers.other.code));
  });

  it.each([
    {
      readError: new Error("Internal Prisma context: customer credit query"),
      log: true,
    },
    { invalidOutput: true, log: true },
  ])(
    "returns safe 500 Problem Details for failed reads or invalid responses",
    async (options) => {
      const { get, logs } = setup(options);
      const response = await get(`/customers?q=${customers.own.cnpj}`)
        .expect(500)
        .expect("Content-Type", /application\/problem\+json/);
      expect(response.body).toMatchObject({
        status: 500,
        title: "Internal Server Error",
      });
      for (const sensitive of [
        customers.own.cnpj,
        "Internal Prisma context",
        token("seller"),
      ]) {
        expect(response.text).not.toContain(sensitive);
        expect(logs()).not.toContain(sensitive);
      }
      expect(response.body).not.toHaveProperty("stack");
    },
  );

  it.each([
    ["/customers", [400, 401, 403, 500]],
    ["/customers/{code}", [400, 401, 403, 404, 500]],
  ] as const)(
    "publishes the validated contract for %s",
    async (path, statuses) => {
      const response = await setup().raw("/openapi.json").expect(200);
      const operation = response.body.paths[path]?.get;
      expect(operation).toMatchObject({
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            content: { "application/json": { schema: expect.any(Object) } },
          },
        },
      });
      expect(operation.parameters).toEqual(
        expect.arrayContaining([
          path === "/customers"
            ? expect.objectContaining({
                name: "q",
                in: "query",
                required: false,
              })
            : expect.objectContaining({
                name: "code",
                in: "path",
                required: true,
              }),
        ]),
      );
      for (const status of statuses) {
        expect(
          operation.responses[status].content["application/problem+json"]
            .schema,
        ).toBeDefined();
      }
    },
  );
});
