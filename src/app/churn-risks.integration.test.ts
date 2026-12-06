import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  customerTestEnvironment,
  customers,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import {
  SAMPLE_MODEL_VERSION,
  seedChurnSample,
} from "../modules/churn-risks/churn-risk-sample.js";
import { PrismaClient } from "../shared/database/generated/client.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const NOW = new Date("2026-12-04T15:00:00.000Z");
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const monthsAgo = (months: number) => {
  const date = new Date(NOW);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
};
const WEEK_1 = new Date("2026-11-24T09:00:00.000Z");
const WEEK_2 = new Date("2026-12-01T09:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: PrismaClient;
let app: ReturnType<typeof createApp>;
const userIds: Record<string, number> = {};
const userId = (key: string) => {
  const id = userIds[key];
  if (id === undefined) throw new Error(`Unknown test user ${key}`);
  return id;
};

const base = { ...customers.own, legalName: "Cliente", cnpj: "00000000000100" };
const churnCustomers = {
  boaVista: {
    ...base,
    code: "F27-100",
    legalName: "Construtora Boa Vista",
    segment: "Construtora",
    sellerCode: "V01",
  },
  recife: {
    ...base,
    code: "F27-200",
    legalName: "Eletro Recife",
    segment: "Varejo",
    sellerCode: "V01",
  },
  olinda: {
    ...base,
    code: "F27-300",
    legalName: "Construtora Olinda",
    segment: "Construtora",
    sellerCode: "V02",
  },
  inactive: {
    ...base,
    code: "F27-400",
    status: "INACTIVE" as const,
    sellerCode: "V01",
  },
  blocked: {
    ...base,
    code: "F27-500",
    status: "BLOCKED" as const,
    sellerCode: "V01",
  },
  orphan: {
    ...base,
    code: "F27-700",
    legalName: "Sem Vendedor",
    segment: "Indústria",
    sellerCode: "V09",
  },
  noRisk: { ...base, code: "F27-800", legalName: "Sem Cálculo" },
};

const users: Record<
  string,
  { role: Role; sellerCode: string | null; name: string }
> = {
  patricia: { role: "SELLER", sellerCode: "V01", name: "Patrícia Lins" },
  ana: { role: "SELLER", sellerCode: "V01", name: "Ana Prado" },
  manager: { role: "MANAGER", sellerCode: null, name: "Marina Costa" },
};

const risk = (
  customerCode: string,
  probability: number,
  band: "HIGH" | "MEDIUM" | "LOW",
  calculatedAt: Date,
) => ({
  customerCode,
  probability,
  band,
  calculatedAt,
  mainReason: `Motivo ${band.toLowerCase()}`,
  modelVersion: "test-1",
});

const get = (path: string, actor: string) =>
  request(app)
    .get(path)
    .set("Authorization", `Bearer f27-integration-${actor}`);
const post = (path: string, actor: string, body: object) =>
  request(app)
    .post(path)
    .set("Authorization", `Bearer f27-integration-${actor}`)
    .send(body);
const codes = (response: { body: { items: { customerCode: string }[] } }) =>
  response.body.items.map(({ customerCode }) => customerCode);

beforeAll(async () => {
  postgres = await startPostgres(
    "f27_churn_test",
    process.env.F27_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = new PrismaClient({
    adapter: new PrismaPg({ connectionString: postgres.url }),
  });

  await database.customer.createMany({
    data: Object.values(churnCustomers).map((customer, index) => ({
      ...customer,
      cnpj: String(10000000000000 + index),
    })),
  });
  // Patrícia is created first, so she names the shared seller code V01.
  for (const [key, user] of Object.entries(users)) {
    const created = await database.user.create({
      data: {
        ...user,
        email: `${key}@f27.example.test`,
        passwordHash: "unused-session-fixture",
      },
    });
    userIds[key] = created.id;
    await database.session.create({
      data: {
        userId: created.id,
        tokenHash: createHash("sha256")
          .update(`f27-integration-${key}`)
          .digest("hex"),
        lastSeenAt: NOW,
      },
    });
  }
  await database.churnRisk.createMany({
    data: [
      risk(churnCustomers.boaVista.code, 0.4, "MEDIUM", WEEK_1),
      risk(churnCustomers.boaVista.code, 0.82, "HIGH", WEEK_2),
      risk(churnCustomers.recife.code, 0.9, "HIGH", WEEK_1),
      risk(churnCustomers.recife.code, 0.2, "LOW", WEEK_2),
      risk(churnCustomers.olinda.code, 0.55, "MEDIUM", WEEK_2),
      risk(churnCustomers.inactive.code, 0.95, "HIGH", WEEK_2),
      risk(churnCustomers.blocked.code, 0.95, "HIGH", WEEK_2),
      risk(churnCustomers.orphan.code, 0.71, "HIGH", WEEK_2),
    ],
  });
  await database.receivable.createMany({
    data: [
      { months: 13, amountCents: 900_000, source: "SPREADSHEET" as const },
      { months: 6, amountCents: 120_000, source: "SPREADSHEET" as const },
      { days: 10, amountCents: 30_050, source: "ERP" as const },
    ].map(({ months, days, amountCents, source }, index) => {
      const issuedAt = months ? monthsAgo(months) : daysAgo(days ?? 0);
      return {
        number: 27_000 + index,
        customerCode: churnCustomers.boaVista.code,
        installment: "1/1",
        amountCents,
        issuedAt,
        dueAt: issuedAt,
        paidAt: issuedAt,
        status: "PAID" as const,
        source,
      };
    }),
  });

  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: () => NOW,
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F27 / RN-18 / RN-20 churn risk storage", () => {
  it("stores a valid result as written", async () => {
    const stored = await database.churnRisk.findUniqueOrThrow({
      where: {
        customerCode_calculatedAt: {
          customerCode: churnCustomers.boaVista.code,
          calculatedAt: WEEK_2,
        },
      },
    });
    expect(stored).toMatchObject({
      probability: 0.82,
      band: "HIGH",
      mainReason: "Motivo high",
      modelVersion: "test-1",
    });
  });

  // Each case has its own calculation time, so only the rule under test can
  // reject it; a shared time would let the duplicate key reject every case
  // after the first.
  it.each([
    ["probability above 1", { probability: 1.2, calculatedAt: daysAgo(1) }],
    ["negative probability", { probability: -0.1, calculatedAt: daysAgo(2) }],
    ["blank reason", { mainReason: "   ", calculatedAt: daysAgo(4) }],
    ["unknown customer", { customerCode: "F27-UNKNOWN" }],
    ["duplicate calculation", { calculatedAt: WEEK_2 }],
  ])("rejects a %s", async (_label, override) => {
    await expect(
      database.churnRisk.create({
        data: {
          ...risk(churnCustomers.boaVista.code, 0.5, "MEDIUM", NOW),
          ...override,
        },
      }),
    ).rejects.toThrow();
    expect(
      await database.churnRisk.count({ where: { modelVersion: "test-1" } }),
    ).toBe(8);
  });

  it("rejects a contact note over 500 characters", async () => {
    await expect(
      database.churnContact.create({
        data: {
          customerCode: churnCustomers.noRisk.code,
          userId: userId("manager"),
          note: "a".repeat(501),
        },
      }),
    ).rejects.toThrow();
  });
});

describe("F27 / US-027 / RN-08 at-risk listing against PostgreSQL", () => {
  it("lists the latest result of each active customer, HIGH and MEDIUM, highest first", async () => {
    expect(codes(await get("/churn-risks", "manager").expect(200))).toEqual([
      churnCustomers.boaVista.code,
      churnCustomers.orphan.code,
      churnCustomers.olinda.code,
    ]);
  });

  it("returns the LOW band on request, by the latest result only", async () => {
    expect(
      codes(await get("/churn-risks?band=LOW", "manager").expect(200)),
    ).toEqual([churnCustomers.recife.code]);
  });

  it("filters by seller and segment", async () => {
    expect(
      codes(
        await get(
          "/churn-risks?sellerCode=V02&segment=Construtora",
          "manager",
        ).expect(200),
      ),
    ).toEqual([churnCustomers.olinda.code]);
  });

  it("gives a seller only their portfolio", async () => {
    expect(codes(await get("/churn-risks", "patricia").expect(200))).toEqual([
      churnCustomers.boaVista.code,
    ]);
  });

  it("carries seller name, last purchase, and revenue from both sources", async () => {
    const response = await get("/churn-risks", "manager").expect(200);
    const [boaVista, orphan] = response.body.items;

    expect(boaVista).toMatchObject({
      customerName: "Construtora Boa Vista",
      segment: "Construtora",
      seller: { code: "V01", name: "Patrícia Lins" },
      band: "HIGH",
      probability: 0.82,
      mainReason: "Motivo high",
      calculatedAt: WEEK_2.toISOString(),
      lastPurchaseAt: daysAgo(10).toISOString(),
      revenueLast12MonthsCents: 150_050,
    });
    expect(orphan).toMatchObject({
      seller: { code: "V09", name: null },
      lastPurchaseAt: null,
      revenueLast12MonthsCents: 0,
    });
  });
});

describe("F27 / US-027 / RN-08 contacts against PostgreSQL", () => {
  it("stores a seller's contact, shows it to the manager, and hides it from another seller", async () => {
    const created = await post(
      `/churn-risks/${churnCustomers.boaVista.code}/contacts`,
      "ana",
      { note: " Ligou na sexta " },
    ).expect(201);

    expect(created.body).toMatchObject({
      customerCode: churnCustomers.boaVista.code,
      contactedAt: NOW.toISOString(),
      note: "Ligou na sexta",
      user: { id: userIds.ana, name: "Ana Prado" },
    });
    const stored = await database.churnContact.findUniqueOrThrow({
      where: { id: created.body.id },
    });
    expect(stored).toMatchObject({ userId: userIds.ana, contactedAt: NOW });

    const managerItem = (await get("/churn-risks", "manager")).body.items[0];
    expect(managerItem.lastContact).toEqual({
      contactedAt: NOW.toISOString(),
      user: { id: userIds.ana, name: "Ana Prado" },
      note: "Ligou na sexta",
    });
    const patriciaItem = (await get("/churn-risks", "patricia")).body.items[0];
    expect(patriciaItem.lastContact).toBeNull();
  });

  it("shows the most recent contact", async () => {
    await database.churnContact.createMany({
      data: [
        {
          customerCode: churnCustomers.olinda.code,
          userId: userId("manager"),
          contactedAt: daysAgo(2),
          note: "mais nova",
        },
        {
          customerCode: churnCustomers.olinda.code,
          userId: userId("manager"),
          contactedAt: daysAgo(5),
          note: "mais velha",
        },
      ],
    });
    const response = await get("/churn-risks?sellerCode=V02", "manager");
    expect(response.body.items[0].lastContact.note).toBe("mais nova");
  });

  it("answers 404 for a customer outside the seller's portfolio and stores nothing", async () => {
    const before = await database.churnContact.count();
    await post(
      `/churn-risks/${churnCustomers.olinda.code}/contacts`,
      "patricia",
      {},
    ).expect(404);
    expect(await database.churnContact.count()).toBe(before);
  });
});

describe("F27 / US-004 customer detail churn risk against PostgreSQL", () => {
  it("carries the latest result", async () => {
    const response = await get(
      `/customers/${churnCustomers.boaVista.code}`,
      "manager",
    ).expect(200);
    expect(response.body.churnRisk).toEqual({
      band: "HIGH",
      mainReason: "Motivo high",
      calculatedAt: WEEK_2.toISOString(),
    });
  });

  it("carries null without a result", async () => {
    const response = await get(
      `/customers/${churnCustomers.noRisk.code}`,
      "manager",
    ).expect(200);
    expect(response.body.churnRisk).toBeNull();
  });
});

describe("F27 local sample churn data against PostgreSQL", () => {
  it("writes two sample results per active customer and does not duplicate on rerun", async () => {
    await seedChurnSample(database, { nodeEnv: "test", now: NOW });
    const afterFirst = await database.churnRisk.count({
      where: { modelVersion: SAMPLE_MODEL_VERSION },
    });
    await seedChurnSample(database, { nodeEnv: "test", now: NOW });
    const afterSecond = await database.churnRisk.count({
      where: { modelVersion: SAMPLE_MODEL_VERSION },
    });

    const activeCount = await database.customer.count({
      where: { status: "ACTIVE" },
    });
    expect(afterFirst).toBe(activeCount * 2);
    expect(afterSecond).toBe(afterFirst);
  });
});
