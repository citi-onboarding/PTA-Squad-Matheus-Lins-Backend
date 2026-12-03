import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CUSTOMER_HEADER,
  ORDER_HEADER,
  RECEIVABLE_HEADER,
  writeCsv,
  writeWorkbook,
} from "../../../tests/support/legacy-files.js";
import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import {
  LEGACY_FILES,
  readCustomerRegister,
  readLegacyOrders,
  readReceivables,
} from "./history-load.readers.js";
import { PrismaHistoryLoadRepository } from "./history-load.repository.js";
import { HistoryLoadService } from "./history-load.service.js";

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let dir = "";

function testDatabase(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

const CLEAN_LINE =
  "894007;C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago";

async function writeLegacyFiles(): Promise<void> {
  await writeWorkbook(dir, LEGACY_FILES.customers, 3, CUSTOMER_HEADER, [
    ["C0021", "Empresa Alfa Ltda", "", "", "", "", "R$ 10.000,00", "ok"],
    [],
    ["", "Empresa Beta Ltda", "", "", "", "", "187 mil", "Ativo"],
    ["TOTAL", "", "", "", "", "", 235000],
  ]);
  const cancelledLine = [
    40490,
    "07/01/2025",
    "Empresa Beta Ltda",
    "Carla",
    null,
    "Luminaria LED 18W",
    "19 un",
    "UN",
    125,
    null,
    "Cancelado",
  ];
  await writeWorkbook(dir, LEGACY_FILES.orders, 4, ORDER_HEADER, [
    [
      40480,
      new Date("2025-01-02T00:00:00.000Z"),
      "C0021",
      "Paty",
      "P00005",
      "Cabo flexivel 2,5mm 100m",
      2,
      "RL",
      60.87,
      { formula: "G5*I5" },
      "Faturado",
    ],
    cancelledLine,
    cancelledLine,
    [],
    ["TOTAL"],
  ]);
  await writeCsv(
    dir,
    [
      RECEIVABLE_HEADER,
      CLEAN_LINE,
      "894008;;40490;1 de 3;R$ 325,50;45661;04-01-2025;;Em aberto",
      "894009;C0021;40480;2/3;-1200,00;02/01/2025;01/03/2025;;Estornado",
      "900500;C0021;1500;1/1;1000,00;05/10/2026;05/11/2026;;em aberto",
      CLEAN_LINE,
    ].join("\r\n"),
    LEGACY_FILES.receivables,
  );
}

function service(): HistoryLoadService {
  const silent = { info: () => undefined, error: () => undefined };
  return new HistoryLoadService({
    files: {
      readCustomerRegister: () =>
        readCustomerRegister(join(dir, LEGACY_FILES.customers)),
      readOrders: () => readLegacyOrders(join(dir, LEGACY_FILES.orders)),
      readReceivables: () =>
        readReceivables(join(dir, LEGACY_FILES.receivables)),
    },
    repository: new PrismaHistoryLoadRepository(testDatabase()),
    clock: () => new Date(),
    logger: silent,
  });
}

async function snapshot() {
  const db = testDatabase();
  return {
    customers: await db.customer.findMany({
      orderBy: { code: "asc" },
      omit: { syncedAt: true },
    }),
    receivables: await db.receivable.findMany({
      orderBy: { number: "asc" },
      omit: { syncedAt: true },
    }),
    issues: await db.historyLoadIssue.findMany({
      orderBy: [{ file: "asc" }, { rowNumber: "asc" }, { reason: "asc" }],
      omit: { updatedAt: true },
    }),
    mappings: await db.legacyCustomerMapping.findMany({
      orderBy: { rowNumber: "asc" },
      omit: { updatedAt: true },
    }),
    orderLines: await db.legacyOrderLine.findMany({
      orderBy: { rowNumber: "asc" },
      omit: { updatedAt: true },
    }),
  };
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f11_history_e2e",
    process.env.HISTORY_LOAD_E2E_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  dir = await mkdtemp(join(tmpdir(), "history-load-e2e-"));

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
        status: "ACTIVE",
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  }
  for (const [code, description, unit] of [
    ["P00005", "Cabo flexivel 2,5mm 100m", "RL"],
    ["P00051", "Luminaria LED 18W", "UN"],
  ] as const) {
    await db.product.create({
      data: {
        code,
        description,
        category: "Electrical",
        unit,
        listPriceCents: 10_000,
        active: true,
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
  for (const entity of ["customers", "products", "receivables"]) {
    await db.syncRun.create({
      data: { type: "ERP_SYNC", entity, result: "SUCCESS" },
    });
  }
  await writeLegacyFiles();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F11 / US-011 history load, end to end", () => {
  it("loads synthetic files through the readers, the service, and the database, and a second run changes nothing (RN-16)", async () => {
    const first = await service().run();
    const stored = await snapshot();
    const second = await service().run();

    expect(first).toEqual({
      status: "completed",
      results: [
        {
          entity: "legacy-customers",
          counts: { read: 4, loaded: 2, discarded: 2, pending: 0 },
        },
        {
          entity: "legacy-receivables",
          counts: { read: 5, loaded: 2, discarded: 3, pending: 0 },
        },
        {
          entity: "legacy-orders",
          counts: { read: 5, loaded: 2, discarded: 3, pending: 0 },
          salesTotalCents: 12_174,
        },
      ],
    });
    expect(second).toEqual(first);
    expect(await snapshot()).toEqual(stored);
    expect(stored.receivables).toMatchObject([
      { number: 894007, customerCode: "C0021", source: "SPREADSHEET" },
      { number: 894008, customerCode: "C0022", source: "SPREADSHEET" },
      { number: 900500, source: "ERP", amountCents: 100_000 },
    ]);
    expect(stored.mappings).toMatchObject([
      { rowNumber: 4, customerCode: "C0021", method: "EXACT_CODE" },
      { rowNumber: 6, customerCode: "C0022", method: "COMPANY_NAME" },
    ]);
    expect(stored.orderLines).toMatchObject([
      {
        rowNumber: 5,
        orderNumber: 40480,
        orderedAt: recifeMidnight("2025-01-02"),
        customerCode: "C0021",
        sellerCode: "V01",
        legacySellerName: "Patrícia Lins",
        productCode: "P00005",
        quantity: 2,
        unitPriceCents: 6087,
        totalCents: 12_174,
        status: "INVOICED",
      },
      {
        rowNumber: 6,
        orderNumber: 40490,
        orderedAt: recifeMidnight("2025-01-07"),
        customerCode: "C0022",
        legacySellerName: "Carla Menezes",
        productCode: "P00051",
        quantity: 19,
        totalCents: 237_500,
        status: "CANCELLED",
      },
    ]);
    expect(
      stored.issues
        .filter(({ file }) => file === "ORDERS")
        .map(({ rowNumber, treatment, reason }) => ({
          rowNumber,
          treatment,
          reason,
        })),
    ).toEqual([
      { rowNumber: 6, treatment: "CORRECTED", reason: "customer_by_name" },
      {
        rowNumber: 6,
        treatment: "CORRECTED",
        reason: "product_by_description",
      },
      { rowNumber: 7, treatment: "DISCARDED", reason: "exact_duplicate" },
      { rowNumber: 8, treatment: "DISCARDED", reason: "blank_row" },
      { rowNumber: 9, treatment: "DISCARDED", reason: "total_row" },
    ]);
    await expect(
      testDatabase().syncRun.count({
        where: { type: "HISTORY_LOAD", result: "SUCCESS" },
      }),
    ).resolves.toBe(6);
  });
});
