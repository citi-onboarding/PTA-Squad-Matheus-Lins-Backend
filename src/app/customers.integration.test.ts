import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import { PrismaPg } from "@prisma/adapter-pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customerTestEnvironment,
  customers,
  evaluationTime,
  receivables,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { PrismaClient } from "../shared/database/generated/client.js";
import { createApp } from "./create-app.js";

let postgres: TestPostgres | undefined;

function connect(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
    log: [{ emit: "event", level: "query" }],
  });
}

let database: ReturnType<typeof connect>;
let app: ReturnType<typeof createApp>;
const queries: string[] = [];
const sampleCustomerCount = 120;
const titlesPerSampleCustomer = 4;

function get(path: string, actor = "seller") {
  return request(app)
    .get(path)
    .set("Authorization", `Bearer f04-integration-${actor}`);
}

function search(term?: string, actor?: string) {
  const query = term === undefined ? "" : `?q=${encodeURIComponent(term)}`;
  return get(`/customers${query}`, actor);
}

const detail = (code: string) => `/customers/${encodeURIComponent(code)}`;

/** Customers with receivables of both sources (F11, US-011, RN-01, RN-09). */
const mixedSources = {
  open: {
    ...customers.own,
    code: "CLI-F11-MIX",
    legalName: "Fonte Mista Comercial",
    cnpj: "44567890000145",
    creditLimitCents: 5_000_000,
  },
  overdue: {
    ...customers.own,
    code: "CLI-F11-OVERDUE",
    legalName: "Fonte Vencida Comercial",
    cnpj: "55678901000156",
    creditLimitCents: 1_000_000,
  },
} as const;

const mixedSourceReceivables = [
  {
    ...receivables.open,
    number: 9101,
    customerCode: mixedSources.open.code,
    amountCents: 1_000_000,
    source: "ERP" as const,
  },
  {
    ...receivables.open,
    number: 9102,
    customerCode: mixedSources.open.code,
    amountCents: 2_000_000,
    source: "SPREADSHEET" as const,
  },
  {
    ...receivables.overdue,
    number: 9111,
    customerCode: mixedSources.overdue.code,
    amountCents: 250_000,
    source: "ERP" as const,
  },
  {
    ...receivables.overdue,
    number: 9112,
    customerCode: mixedSources.overdue.code,
    amountCents: 600_000,
    dueAt: new Date("2026-09-01T03:00:00.000Z"),
    source: "SPREADSHEET" as const,
  },
];

let sellerUserId = 0;

beforeAll(async () => {
  postgres = await startPostgres(
    "f04_customers_test",
    process.env.F04_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = connect(postgres.url);
  database.$on("query", ({ query }) => queries.push(query));

  const fixtures = [
    ...Object.values(customers),
    ...Object.values(mixedSources),
  ];
  const samples = Array.from(
    { length: sampleCustomerCount - fixtures.length },
    (_, index) => ({
      ...customers.own,
      code: `LOAD-${index}`,
      legalName: `Sample Customer ${index}`,
      cnpj: String(90000000000000 + index),
      sellerCode: index % 2 === 0 ? "V01" : "V02",
    }),
  );
  await database.customer.createMany({ data: [...fixtures, ...samples] });
  await database.receivable.createMany({
    data: [
      ...Object.values(receivables),
      ...mixedSourceReceivables,
      ...samples.flatMap(({ code }, index) =>
        Array.from({ length: titlesPerSampleCustomer }, (_, title) => ({
          ...receivables.open,
          number: 10_000 + index * titlesPerSampleCustomer + title,
          customerCode: code,
          status: title % 2 === 0 ? ("OPEN" as const) : ("OVERDUE" as const),
          dueAt:
            title % 2 === 0
              ? receivables.open.dueAt
              : receivables.overdue.dueAt,
        })),
      ),
    ],
  });

  for (const actor of ["seller", "manager", "finance"] as const) {
    const user = await database.user.create({
      data: {
        name: actor,
        email: `${actor}@f04.example.test`,
        passwordHash: "unused-session-fixture",
        role: { seller: "SELLER", manager: "MANAGER", finance: "FINANCE" }[
          actor
        ] as "SELLER" | "MANAGER" | "FINANCE",
        sellerCode: actor === "seller" ? "V01" : null,
      },
    });
    if (actor === "seller") sellerUserId = user.id;
    await database.session.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256")
          .update(`f04-integration-${actor}`)
          .digest("hex"),
        lastSeenAt: evaluationTime(),
      },
    });
  }

  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: evaluationTime,
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F04 / US-004 / RN-01 / RN-08 / RN-13 against PostgreSQL", () => {
  it.each([
    ["ARVORE", [customers.own.code, customers.blocked.code]],
    ["cli-a01", [customers.own.code]],
    ["01.234.567", [customers.own.code]],
    ["01234567", [customers.own.code]],
  ] as const)(
    "searches the stored seller portfolio for %s",
    async (term, codes) => {
      const response = await search(term).expect(200);
      expect(
        response.body.items.map((item: { code: string }) => item.code),
      ).toEqual(codes);
    },
  );

  it("round-trips cents and the stored due instant without mixing titles or statuses", async () => {
    const response = await get(detail(customers.own.code)).expect(200);
    expect(response.body).toMatchObject({
      creditLimitCents: 1_000_000,
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      availableLimitCents: 250_000,
      overdueReceivables: [
        {
          number: 9001,
          installment: "1/2",
          amountCents: 250_000,
          dueAt: "2026-11-20T03:00:00.000Z",
          daysOverdue: 10,
        },
      ],
    });
    const other = await get(detail(customers.other.code), "finance").expect(
      200,
    );
    expect(other.body.availableLimitCents).toBe(-200_000);
    await get(detail(customers.own.code.toLowerCase())).expect(404);
    await get(detail(customers.other.code)).expect(403);
  });

  it.each([
    ["no-customer-matches-this", 0],
    ["cli-a01", 1],
    [undefined, 120],
  ] as const)(
    "bounds customer queries for %s with %i matches",
    async (term, size) => {
      queries.length = 0;
      const response = await search(term, "manager").expect(200);
      expect(response.body.items).toHaveLength(size);

      const customerQueries = queries.filter((query) =>
        /"(?:Customer|Receivable)"/.test(query),
      );
      expect(customerQueries.length).toBeGreaterThan(0);
      expect(customerQueries.length).toBeLessThanOrEqual(2);
      expect(
        customerQueries.every((query) => /^\s*SELECT\b/i.test(query)),
      ).toBe(true);
      if (size === 0)
        expect(customerQueries.join(" ")).not.toContain('"Receivable"');
    },
  );

  it("leaves stored customer and receivable rows intact after successful lookups", async () => {
    const snapshot = () =>
      Promise.all([
        database.customer.findMany({ orderBy: { code: "asc" } }),
        database.receivable.findMany({ orderBy: { number: "asc" } }),
      ]);
    const before = await snapshot();
    queries.length = 0;
    await search("arvore", "finance").expect(200);
    await get(detail(customers.own.code)).expect(200);
    const customerQueries = queries.filter((query) =>
      /"(?:Customer|Receivable)"/.test(query),
    );
    expect(
      customerQueries.filter((query) =>
        /^\s*(INSERT|UPDATE|DELETE)\b/i.test(query),
      ),
    ).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it("meets the authenticated search p95 target on a representative dataset", async () => {
    const terms = [
      undefined,
      "Sample Customer",
      "cli-a01",
      "01.234.567/0001-89",
    ];
    const roles = ["seller", "manager", "finance"];
    const mix = roles.flatMap((actor) =>
      terms.map((term) => ({ actor, term })),
    );
    const timeSearch = async ({ actor, term }: (typeof mix)[number]) => {
      const start = performance.now();
      await search(term, actor).expect(200);
      return performance.now() - start;
    };

    for (const scenario of mix) await timeSearch(scenario);

    const measurements: number[] = [];
    for (let repeat = 0; repeat < 10; repeat += 1) {
      for (const scenario of mix) measurements.push(await timeSearch(scenario));
    }
    measurements.sort((a, b) => a - b);
    const p50 = measurements[Math.ceil(measurements.length * 0.5) - 1];
    const p95 = measurements[Math.ceil(measurements.length * 0.95) - 1];
    console.info("F04 search timing", {
      platform: process.platform,
      node: process.version,
      database: "PostgreSQL",
      customers: sampleCustomerCount,
      receivables:
        (sampleCustomerCount -
          Object.keys(customers).length -
          Object.keys(mixedSources).length) *
          titlesPerSampleCustomer +
        Object.keys(receivables).length +
        mixedSourceReceivables.length,
      roles,
      terms,
      warmup: mix.length,
      samples: measurements.length,
      concurrency: 1,
      p50Milliseconds: p50,
      p95Milliseconds: p95,
    });
    expect(p95).toBeLessThan(2_000);
  }, 120_000);
});

describe("F11 / US-011 / RN-01 / RN-09 credit counts only ERP receivables", () => {
  it("leaves an open spreadsheet receivable out of the customer record", async () => {
    const response = await get(detail(mixedSources.open.code)).expect(200);

    expect(response.body).toMatchObject({
      creditLimitCents: 5_000_000,
      openAmountCents: 1_000_000,
      overdueAmountCents: 0,
      availableLimitCents: 4_000_000,
      overdueReceivables: [],
    });
  });

  it("leaves an overdue spreadsheet receivable out of the overdue list and amount", async () => {
    const response = await get(detail(mixedSources.overdue.code)).expect(200);

    expect(response.body).toMatchObject({
      creditLimitCents: 1_000_000,
      openAmountCents: 0,
      overdueAmountCents: 250_000,
      availableLimitCents: 750_000,
    });
    expect(
      response.body.overdueReceivables.map(
        (receivable: { number: number }) => receivable.number,
      ),
    ).toEqual([9111]);
  });

  it("lists the same available limits as the customer records", async () => {
    const response = await search("cli-f11").expect(200);

    expect(
      Object.fromEntries(
        response.body.items.map(
          (item: { code: string; availableLimitCents: number }) => [
            item.code,
            item.availableLimitCents,
          ],
        ),
      ),
    ).toEqual({
      [mixedSources.open.code]: 4_000_000,
      [mixedSources.overdue.code]: 750_000,
    });
  });

  it("shows on the order the same available limit as the customer record and the excess from it", async () => {
    const order = await database.order.create({
      data: {
        customerCode: mixedSources.open.code,
        sellerUserId,
        totalCents: 4_500_000,
        status: "DRAFT",
      },
    });

    const response = await get(`/orders/${String(order.id)}`).expect(200);
    const record = await get(detail(mixedSources.open.code)).expect(200);

    expect(response.body).toMatchObject({
      totalCents: 4_500_000,
      availableLimitCents: 4_000_000,
      excessCents: 500_000,
    });
    expect(response.body.availableLimitCents).toBe(
      record.body.availableLimitCents,
    );
  });
});
