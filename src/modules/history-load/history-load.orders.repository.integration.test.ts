import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import type { LegacyOrderLine, OrdersPlan } from "./history-load.orders.js";
import { PrismaHistoryLoadRepository } from "./history-load.repository.js";
import type { RunTimes } from "./history-load.repository.js";
import type { LoadIssue } from "./history-load.types.js";

let postgres: TestPostgres | undefined;
let database: Database | undefined;

function testDatabase(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

const repository = () => new PrismaHistoryLoadRepository(testDatabase());

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

const run: RunTimes = {
  startedAt: new Date("2026-12-02T12:00:00.000Z"),
  finishedAt: new Date("2026-12-02T12:00:05.000Z"),
};

function line(overrides: Partial<LegacyOrderLine> = {}): LegacyOrderLine {
  return {
    rowNumber: 5,
    orderNumber: 40480,
    orderedAt: recifeMidnight("2025-01-02"),
    customerCode: "C0021",
    sellerCode: "V01",
    legacySellerName: "Patrícia Lins",
    productCode: "P00005",
    quantity: 3,
    unitPriceCents: 6087,
    totalCents: 18_261,
    status: "INVOICED",
    rowText: "40480;2025-01-02;C0021;Paty;P00005;Cabo;3;RL;60.87;;Faturado",
    ...overrides,
  };
}

function ordersPlan(
  lines: LegacyOrderLine[],
  issues: LoadIssue[] = [],
): OrdersPlan {
  const count = (treatment: string) =>
    issues.filter((issue) => issue.treatment === treatment).length;
  return {
    lines,
    issues,
    counts: {
      read: lines.length + count("DISCARDED") + count("PENDING"),
      loaded: lines.length,
      discarded: count("DISCARDED"),
      pending: count("PENDING"),
    },
    salesTotalCents: lines
      .filter(({ status }) => status === "INVOICED")
      .reduce((sum, { totalCents }) => sum + totalCents, 0),
  };
}

const storedLines = () =>
  testDatabase().legacyOrderLine.findMany({
    orderBy: [{ orderNumber: "asc" }, { productCode: "asc" }],
    omit: { updatedAt: true },
  });

async function seedErpData(): Promise<void> {
  const db = testDatabase();
  for (const [code, legalName, sellerCode] of [
    ["C0021", "Empresa Alfa Ltda", "V01"],
    ["C0042", "Empresa Gama Ltda", "V03"],
  ] as const) {
    await db.customer.create({
      data: {
        code,
        legalName,
        cnpj: "00000000000000",
        city: "Recife",
        state: "PE",
        segment: "Construction",
        creditLimitCents: 5_000_000,
        sellerCode,
        registeredAt: recifeMidnight("2021-12-20"),
        status: "ACTIVE",
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  }
  for (const [code, description, unit, active] of [
    ["P00005", "Cabo flexivel 2,5mm 100m", "RL", true],
    ["P00007", "Disjuntor bipolar 40A", "UN", false],
  ] as const) {
    await db.product.create({
      data: {
        code,
        description,
        category: "Electrical",
        unit,
        listPriceCents: 10_000,
        active,
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  }
  await db.receivable.create({
    data: {
      number: 900500,
      customerCode: "C0021",
      erpOrderNumber: 40480,
      installment: "1/1",
      amountCents: 100_000,
      issuedAt: recifeMidnight("2026-10-05"),
      dueAt: recifeMidnight("2026-11-05"),
      status: "OPEN",
      source: "ERP",
      erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
    },
  });
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f11_legacy_orders",
    process.env.LEGACY_ORDERS_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

beforeEach(async () => {
  const db = testDatabase();
  await db.legacyOrderLine.deleteMany();
  await db.historyLoadIssue.deleteMany();
  await db.legacyCustomerMapping.deleteMany();
  await db.receivable.deleteMany();
  await db.syncRun.deleteMany();
  await db.orderStatusHistory.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.user.deleteMany();
  await db.product.deleteMany();
  await db.customer.deleteMany();
  await seedErpData();
});

describe("F11 / US-011 legacy order lines repository", () => {
  it("lists the ERP customers with their sellers and every ERP product, inactive ones included", async () => {
    await expect(repository().listErpCustomers()).resolves.toEqual([
      { code: "C0021", legalName: "Empresa Alfa Ltda", sellerCode: "V01" },
      { code: "C0042", legalName: "Empresa Gama Ltda", sellerCode: "V03" },
    ]);
    await expect(repository().listErpProducts()).resolves.toEqual([
      { code: "P00005", description: "Cabo flexivel 2,5mm 100m", unit: "RL" },
      { code: "P00007", description: "Disjuntor bipolar 40A", unit: "UN" },
    ]);
  });

  it("stores the lines, the ORDERS issues, and a SUCCESS run with counts (RN-16)", async () => {
    const issues: LoadIssue[] = [
      { rowNumber: 2408, treatment: "DISCARDED", reason: "exact_duplicate" },
      {
        rowNumber: 2007,
        treatment: "CORRECTED",
        reason: "quantity_corrected",
        originalValue: "2500",
        correctedValue: "25",
      },
    ];

    await repository().saveOrderLines(
      ordersPlan(
        [
          line(),
          line({
            rowNumber: 2007,
            orderNumber: 41115,
            productCode: "P00007",
            customerCode: "C0042",
            sellerCode: "V03",
            legacySellerName: null,
            quantity: 25,
            unitPriceCents: 1000,
            totalCents: 25_000,
            status: "CANCELLED",
          }),
        ],
        issues,
      ),
      run,
    );

    await expect(storedLines()).resolves.toMatchObject([
      {
        orderNumber: 40480,
        rowNumber: 5,
        orderedAt: recifeMidnight("2025-01-02"),
        customerCode: "C0021",
        sellerCode: "V01",
        legacySellerName: "Patrícia Lins",
        productCode: "P00005",
        quantity: 3,
        unitPriceCents: 6087,
        totalCents: 18_261,
        status: "INVOICED",
        rowText: line().rowText,
      },
      {
        orderNumber: 41115,
        productCode: "P00007",
        quantity: 25,
        status: "CANCELLED",
        legacySellerName: null,
      },
    ]);
    await expect(
      testDatabase().historyLoadIssue.findMany({
        orderBy: { rowNumber: "asc" },
        omit: { id: true, updatedAt: true },
      }),
    ).resolves.toEqual([
      {
        file: "ORDERS",
        rowNumber: 2007,
        treatment: "CORRECTED",
        reason: "quantity_corrected",
        originalValue: "2500",
        correctedValue: "25",
        rawRow: null,
      },
      {
        file: "ORDERS",
        rowNumber: 2408,
        treatment: "DISCARDED",
        reason: "exact_duplicate",
        originalValue: null,
        correctedValue: null,
        rawRow: null,
      },
    ]);
    await expect(
      testDatabase().syncRun.findMany({ omit: { id: true } }),
    ).resolves.toEqual([
      {
        type: "HISTORY_LOAD",
        entity: "legacy-orders",
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        result: "SUCCESS",
        itemsRead: 3,
        itemsRejected: 1,
        itemsLoaded: 2,
        itemsDiscarded: 1,
        itemsPending: 0,
        cursorAt: null,
        error: null,
      },
    ]);
  });

  it("leaves the same lines, ids, and issues when the same plan is saved twice (RN-16)", async () => {
    const plan = ordersPlan(
      [line(), line({ rowNumber: 6, productCode: "P00007", quantity: 25 })],
      [{ rowNumber: 7, treatment: "PENDING", reason: "conflicting_duplicate" }],
    );

    await repository().saveOrderLines(plan, run);
    const first = {
      lines: await storedLines(),
      issues: await testDatabase().historyLoadIssue.findMany({
        omit: { updatedAt: true },
      }),
    };
    await repository().saveOrderLines(plan, run);

    await expect(storedLines()).resolves.toEqual(first.lines);
    await expect(
      testDatabase().historyLoadIssue.findMany({ omit: { updatedAt: true } }),
    ).resolves.toEqual(first.issues);
    expect(first.lines).toHaveLength(2);
  });

  it("updates a changed line in place and removes a line no longer planned", async () => {
    await repository().saveOrderLines(
      ordersPlan([
        line({ quantity: 2500, totalCents: 15_217_500 }),
        line({ rowNumber: 6, productCode: "P00007" }),
      ]),
      run,
    );
    const [before] = await storedLines();

    await repository().saveOrderLines(
      ordersPlan([line({ quantity: 25, totalCents: 152_175 })]),
      run,
    );

    const after = await storedLines();
    expect(after).toEqual([
      expect.objectContaining({
        id: before?.id,
        productCode: "P00005",
        quantity: 25,
        totalCents: 152_175,
      }),
    ]);
  });

  it("replaces only the orders issues and keeps the other files' issues", async () => {
    const db = testDatabase();
    await db.historyLoadIssue.create({
      data: {
        file: "RECEIVABLES",
        rowNumber: 1243,
        treatment: "DISCARDED",
        reason: "exact_duplicate",
      },
    });
    await repository().saveOrderLines(
      ordersPlan(
        [line()],
        [{ rowNumber: 14, treatment: "DISCARDED", reason: "blank_row" }],
      ),
      run,
    );

    await repository().saveOrderLines(
      ordersPlan(
        [line()],
        [{ rowNumber: 15, treatment: "DISCARDED", reason: "total_row" }],
      ),
      run,
    );

    await expect(
      db.historyLoadIssue.findMany({
        orderBy: { rowNumber: "asc" },
        select: { file: true, rowNumber: true, reason: true },
      }),
    ).resolves.toEqual([
      { file: "ORDERS", rowNumber: 15, reason: "total_row" },
      { file: "RECEIVABLES", rowNumber: 1243, reason: "exact_duplicate" },
    ]);
  });

  it("never changes portal orders, customers, products, or receivables", async () => {
    const db = testDatabase();
    const seller = await db.user.create({
      data: {
        name: "Seller",
        email: "seller-f11-orders@example.com",
        passwordHash: "test-hash",
        role: "SELLER",
      },
    });
    await db.order.create({
      data: { customerCode: "C0021", sellerUserId: seller.id },
    });
    const snapshot = async () => ({
      orders: await db.order.findMany({ include: { items: true } }),
      customers: await db.customer.findMany({ orderBy: { code: "asc" } }),
      products: await db.product.findMany({ orderBy: { code: "asc" } }),
      receivables: await db.receivable.findMany({ orderBy: { number: "asc" } }),
    });
    const before = await snapshot();

    await repository().saveOrderLines(ordersPlan([line()]), run);

    await expect(snapshot()).resolves.toEqual(before);
    await expect(db.orderItem.count()).resolves.toBe(0);
  });

  it("allows one line per order and product in the database (RN-06)", async () => {
    const db = testDatabase();
    await db.legacyOrderLine.create({ data: line() });

    await expect(
      db.legacyOrderLine.create({ data: line({ rowNumber: 6, quantity: 4 }) }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
