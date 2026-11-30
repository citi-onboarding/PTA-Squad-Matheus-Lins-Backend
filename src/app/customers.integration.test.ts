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

beforeAll(async () => {
  postgres = await startPostgres(
    "f04_customers_test",
    process.env.F04_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = connect(postgres.url);
  database.$on("query", ({ query }) => queries.push(query));

  const fixtures = Object.values(customers);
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
        (sampleCustomerCount - Object.keys(customers).length) *
          titlesPerSampleCustomer +
        Object.keys(receivables).length,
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
