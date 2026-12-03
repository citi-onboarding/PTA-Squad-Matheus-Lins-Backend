import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import type { CustomerRegisterPlan } from "./history-load.customers.js";
import type {
  LegacyReceivable,
  ReceivablesPlan,
} from "./history-load.receivables.js";
import {
  ErpChangedError,
  PrismaHistoryLoadRepository,
} from "./history-load.repository.js";
import type { RunTimes } from "./history-load.repository.js";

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

function legacyReceivable(
  number: number,
  overrides: Partial<LegacyReceivable> = {},
): LegacyReceivable {
  return {
    rowNumber: 2,
    number,
    customerCode: "C0021",
    legacyOrderNumber: 40480,
    installment: "1/3",
    amountCents: 235_878,
    issuedAt: recifeMidnight("2025-01-02"),
    dueAt: recifeMidnight("2025-02-01"),
    paidAt: recifeMidnight("2025-01-30"),
    status: "PAID",
    legacyRowText: `${String(number)};C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago`,
    ...overrides,
  };
}

function receivablesPlan(
  receivables: LegacyReceivable[],
  issues: ReceivablesPlan["issues"] = [],
): ReceivablesPlan {
  const count = (treatment: string) =>
    issues.filter((issue) => issue.treatment === treatment).length;
  return {
    receivables,
    issues,
    counts: {
      read: receivables.length + count("DISCARDED") + count("PENDING"),
      loaded: receivables.length,
      discarded: count("DISCARDED"),
      pending: count("PENDING"),
    },
  };
}

const customerPlan: CustomerRegisterPlan = {
  mappings: [
    {
      rowNumber: 4,
      legacyCode: "C0021",
      legacyName: "Empresa Alfa",
      customerCode: "C0021",
      method: "EXACT_CODE",
    },
    {
      rowNumber: 11,
      legacyCode: null,
      legacyName: "Empresa Beta",
      customerCode: "C0022",
      method: "COMPANY_NAME",
    },
  ],
  issues: [{ rowNumber: 14, treatment: "DISCARDED", reason: "blank_row" }],
  counts: { read: 3, loaded: 2, discarded: 1, pending: 0 },
};

async function seedErpData(): Promise<void> {
  const db = testDatabase();
  for (const [code, legalName] of [
    ["C0021", "Empresa Alfa Ltda"],
    ["C0022", "Empresa Beta Ltda"],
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
        sellerCode: "V01",
        registeredAt: recifeMidnight("2021-12-20"),
        status: "BLOCKED",
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  }
  await db.receivable.create({
    data: {
      number: 900500,
      customerCode: "C0021",
      erpOrderNumber: 1500,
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
    "f11_history_load",
    process.env.HISTORY_LOAD_TEST_DATABASE_URL,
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
  await db.historyLoadIssue.deleteMany();
  await db.legacyCustomerMapping.deleteMany();
  await db.receivable.deleteMany();
  await db.syncRun.deleteMany();
  await db.orderStatusHistory.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.user.deleteMany();
  await db.customer.deleteMany();
  await seedErpData();
});

describe("F11 / US-011 history load repository", () => {
  it("reports an ERP sync only after a successful run of that entity", async () => {
    const db = testDatabase();
    await db.syncRun.create({
      data: { type: "ERP_SYNC", entity: "customers", result: "SUCCESS" },
    });
    await db.syncRun.create({
      data: { type: "ERP_SYNC", entity: "receivables", result: "FAILURE" },
    });

    await expect(repository().hasSuccessfulErpSync("customers")).resolves.toBe(
      true,
    );
    await expect(
      repository().hasSuccessfulErpSync("receivables"),
    ).resolves.toBe(false);
  });

  it("lists the ERP customers and only the numbers of ERP receivables", async () => {
    await repository().saveReceivables(
      receivablesPlan([legacyReceivable(894007)]),
      run,
    );

    await expect(repository().listErpCustomers()).resolves.toEqual(
      expect.arrayContaining([
        { code: "C0021", legalName: "Empresa Alfa Ltda", sellerCode: "V01" },
        { code: "C0022", legalName: "Empresa Beta Ltda", sellerCode: "V01" },
      ]),
    );
    await expect(repository().listErpReceivableNumbers()).resolves.toEqual(
      new Set([900500]),
    );
  });

  it("stores spreadsheet receivables with their legacy fields and a SUCCESS run with counts (RN-16)", async () => {
    await repository().saveReceivables(
      receivablesPlan(
        [legacyReceivable(894007)],
        [
          {
            rowNumber: 1243,
            treatment: "DISCARDED",
            reason: "exact_duplicate",
          },
          {
            rowNumber: 60,
            treatment: "PENDING",
            reason: "october_not_in_erp",
            originalValue: "900700",
          },
        ],
      ),
      run,
    );

    const db = testDatabase();
    await expect(
      db.receivable.findUnique({ where: { number: 894007 } }),
    ).resolves.toMatchObject({
      customerCode: "C0021",
      source: "SPREADSHEET",
      legacyOrderNumber: 40480,
      erpOrderNumber: null,
      erpUpdatedAt: null,
      amountCents: 235_878,
      status: "PAID",
      legacyRowText: legacyReceivable(894007).legacyRowText,
    });
    await expect(
      db.historyLoadIssue.findMany({
        orderBy: { rowNumber: "asc" },
        select: {
          file: true,
          rowNumber: true,
          treatment: true,
          reason: true,
          originalValue: true,
        },
      }),
    ).resolves.toEqual([
      {
        file: "RECEIVABLES",
        rowNumber: 60,
        treatment: "PENDING",
        reason: "october_not_in_erp",
        originalValue: "900700",
      },
      {
        file: "RECEIVABLES",
        rowNumber: 1243,
        treatment: "DISCARDED",
        reason: "exact_duplicate",
        originalValue: null,
      },
    ]);
    await expect(
      db.syncRun.findMany({ where: { type: "HISTORY_LOAD" } }),
    ).resolves.toEqual([
      expect.objectContaining({
        entity: "legacy-receivables",
        result: "SUCCESS",
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        itemsRead: 3,
        itemsLoaded: 1,
        itemsDiscarded: 1,
        itemsPending: 1,
        itemsRejected: 2,
      }),
    ]);
  });

  it("refuses a plan that claims a receivable now stored from the ERP and writes nothing (RN-09, RN-16)", async () => {
    const save = repository().saveReceivables(
      receivablesPlan(
        [
          legacyReceivable(894007),
          legacyReceivable(900500, { amountCents: 1, status: "PAID" }),
        ],
        [
          {
            rowNumber: 4,
            treatment: "DISCARDED",
            reason: "reversed_receivable",
          },
        ],
      ),
      run,
    );

    await expect(save).rejects.toBeInstanceOf(ErpChangedError);
    const db = testDatabase();
    await expect(
      db.receivable.findUnique({ where: { number: 900500 } }),
    ).resolves.toMatchObject({
      source: "ERP",
      amountCents: 100_000,
      status: "OPEN",
      erpOrderNumber: 1500,
      legacyRowText: null,
    });
    await expect(
      db.receivable.count({ where: { source: "SPREADSHEET" } }),
    ).resolves.toBe(0);
    await expect(db.historyLoadIssue.count()).resolves.toBe(0);
    await expect(
      db.syncRun.count({ where: { type: "HISTORY_LOAD" } }),
    ).resolves.toBe(0);
  });

  it("reports a running ERP sync", async () => {
    const db = testDatabase();
    await expect(repository().hasRunningErpSync()).resolves.toBe(false);

    await db.syncRun.create({
      data: { type: "ERP_SYNC", entity: "products", result: "RUNNING" },
    });

    await expect(repository().hasRunningErpSync()).resolves.toBe(true);
  });

  it("never touches orders or order items", async () => {
    const db = testDatabase();
    const seller = await db.user.create({
      data: {
        name: "Seller",
        email: "seller-f11@example.com",
        passwordHash: "test-hash",
        role: "SELLER",
      },
    });
    await db.order.create({
      data: { customerCode: "C0021", sellerUserId: seller.id },
    });
    const before = {
      orders: await db.order.findMany({ include: { items: true } }),
    };

    await repository().saveCustomerRegister(customerPlan, run);
    await repository().saveReceivables(
      receivablesPlan([legacyReceivable(894007)]),
      run,
    );

    await expect(
      db.order.findMany({ include: { items: true } }),
    ).resolves.toEqual(before.orders);
    await expect(db.orderItem.count()).resolves.toBe(0);
  });

  it("leaves the same data when the same plan is saved twice (RN-16)", async () => {
    const plan = receivablesPlan(
      [legacyReceivable(894007), legacyReceivable(894008, { rowNumber: 3 })],
      [{ rowNumber: 4, treatment: "DISCARDED", reason: "reversed_receivable" }],
    );
    await repository().saveCustomerRegister(customerPlan, run);
    await repository().saveReceivables(plan, run);
    const db = testDatabase();
    const snapshot = async () => ({
      receivables: await db.receivable.findMany({
        orderBy: { number: "asc" },
        omit: { syncedAt: true },
      }),
      issues: await db.historyLoadIssue.findMany({
        orderBy: [{ file: "asc" }, { rowNumber: "asc" }],
        omit: { updatedAt: true },
      }),
      mappings: await db.legacyCustomerMapping.findMany({
        orderBy: { rowNumber: "asc" },
        omit: { updatedAt: true },
      }),
    });
    const first = await snapshot();

    await repository().saveCustomerRegister(customerPlan, run);
    await repository().saveReceivables(plan, run);

    expect(await snapshot()).toEqual(first);
    expect(first.receivables).toHaveLength(3);
    expect(first.issues).toHaveLength(2);
    expect(first.mappings).toHaveLength(2);
  });

  it("updates a spreadsheet receivable whose plan changed", async () => {
    await repository().saveReceivables(
      receivablesPlan([legacyReceivable(894007)]),
      run,
    );

    await repository().saveReceivables(
      receivablesPlan([legacyReceivable(894007, { amountCents: 999 })]),
      run,
    );

    await expect(
      testDatabase().receivable.findUnique({ where: { number: 894007 } }),
    ).resolves.toMatchObject({ amountCents: 999, source: "SPREADSHEET" });
  });

  it("replaces the issues of the saved file and keeps the other file's", async () => {
    await repository().saveCustomerRegister(customerPlan, run);
    await repository().saveReceivables(
      receivablesPlan(
        [],
        [
          {
            rowNumber: 4,
            treatment: "DISCARDED",
            reason: "reversed_receivable",
          },
          {
            rowNumber: 5,
            treatment: "PENDING",
            reason: "conflicting_duplicate",
          },
        ],
      ),
      run,
    );

    await repository().saveReceivables(
      receivablesPlan(
        [],
        [
          {
            rowNumber: 5,
            treatment: "PENDING",
            reason: "conflicting_duplicate",
          },
        ],
      ),
      run,
    );

    await expect(
      testDatabase().historyLoadIssue.findMany({
        orderBy: [{ file: "asc" }, { rowNumber: "asc" }],
        select: { file: true, rowNumber: true, reason: true },
      }),
    ).resolves.toEqual([
      { file: "CUSTOMERS", rowNumber: 14, reason: "blank_row" },
      { file: "RECEIVABLES", rowNumber: 5, reason: "conflicting_duplicate" },
    ]);
  });

  it("stores the customer mappings with a SUCCESS run and never changes a customer", async () => {
    const db = testDatabase();
    const before = await db.customer.findMany({ orderBy: { code: "asc" } });

    await repository().saveCustomerRegister(customerPlan, run);

    await expect(
      db.legacyCustomerMapping.findMany({
        orderBy: { rowNumber: "asc" },
        select: {
          rowNumber: true,
          legacyCode: true,
          legacyName: true,
          customerCode: true,
          method: true,
        },
      }),
    ).resolves.toEqual(customerPlan.mappings);
    await expect(
      db.customer.findMany({ orderBy: { code: "asc" } }),
    ).resolves.toEqual(before);
    await expect(
      db.syncRun.findMany({ where: { type: "HISTORY_LOAD" } }),
    ).resolves.toEqual([
      expect.objectContaining({
        entity: "legacy-customers",
        result: "SUCCESS",
        itemsRead: 3,
        itemsLoaded: 2,
        itemsDiscarded: 1,
        itemsPending: 0,
        itemsRejected: 1,
      }),
    ]);
  });

  it("records a FAILURE run and writes nothing else", async () => {
    await repository().recordFailure(
      "legacy-receivables",
      "titulos.csv is missing",
      run,
    );

    const db = testDatabase();
    await expect(
      db.syncRun.findMany({ where: { type: "HISTORY_LOAD" } }),
    ).resolves.toEqual([
      expect.objectContaining({
        entity: "legacy-receivables",
        result: "FAILURE",
        error: "titulos.csv is missing",
        finishedAt: run.finishedAt,
      }),
    ]);
    await expect(db.historyLoadIssue.count()).resolves.toBe(0);
    await expect(
      db.receivable.count({ where: { source: "SPREADSHEET" } }),
    ).resolves.toBe(0);
  });
});
