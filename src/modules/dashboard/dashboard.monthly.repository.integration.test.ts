import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import type {
  LegacyOrderStatus,
  ReceivableSource,
  ReceivableStatus,
} from "../../shared/database/generated/enums.js";
import type {
  AllocatableReceivable,
  IssuedReceivable,
  TimeRange,
} from "./dashboard.repository.js";
import { PrismaDashboardRepository } from "./dashboard.repository.js";

const AT = new Date("2026-12-04T15:00:00.000Z");

/** Recife midnight of a civil date, as the ERP sync and the history load store it. */
const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

/** From the first day of `first` to the first day of the month after `last`, in Recife. */
function months(first: string, last = first): TimeRange {
  const [year, month] = last.split("-").map(Number) as [number, number];
  const next =
    month === 12
      ? `${year + 1}-01`
      : `${year}-${String(month + 1).padStart(2, "0")}`;
  return {
    from: recifeMidnight(`${first}-01`),
    to: recifeMidnight(`${next}-01`),
  };
}

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let repository: PrismaDashboardRepository;
let nextNumber = 200_000;
let nextRow = 1;
let sellerUserId = 0;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

async function customer(code: string, sellerCode: string) {
  await db().customer.create({
    data: {
      code,
      legalName: `Customer ${code}`,
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode,
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status: "ACTIVE",
      erpUpdatedAt: AT,
    },
  });
}

async function product(code: string, category: string) {
  await db().product.create({
    data: {
      code,
      description: `Product ${code}`,
      category,
      unit: "UN",
      listPriceCents: 1_000,
      active: true,
      erpUpdatedAt: AT,
    },
  });
}

async function receivable({
  customerCode,
  amountCents,
  issuedAt,
  source = "ERP",
  status = "OPEN",
  legacyOrderNumber = null,
  erpOrderNumber = null,
}: {
  customerCode: string;
  amountCents: number;
  issuedAt: Date;
  source?: ReceivableSource;
  status?: ReceivableStatus;
  legacyOrderNumber?: number | null;
  erpOrderNumber?: number | null;
}) {
  nextNumber += 1;
  await db().receivable.create({
    data: {
      number: nextNumber,
      customerCode,
      installment: "1/1",
      amountCents,
      issuedAt,
      dueAt: new Date(issuedAt.getTime() + 30 * 86_400_000),
      status,
      source,
      erpUpdatedAt: source === "ERP" ? AT : null,
      legacyOrderNumber,
      erpOrderNumber,
    },
  });
  return nextNumber;
}

async function legacyLine(
  orderNumber: number,
  customerCode: string,
  productCode: string,
  totalCents: number,
  status: LegacyOrderStatus = "INVOICED",
) {
  nextRow += 1;
  await db().legacyOrderLine.create({
    data: {
      orderNumber,
      rowNumber: nextRow,
      orderedAt: recifeMidnight("2025-03-01"),
      customerCode,
      sellerCode: "Ana Souza",
      productCode,
      quantity: 1,
      unitPriceCents: totalCents,
      totalCents,
      status,
      rowText: `row ${nextRow}`,
    },
  });
}

async function portalOrder(
  customerCode: string,
  erpOrderNumber: number,
  items: { productCode: string; subtotalCents: number }[],
) {
  await db().order.create({
    data: {
      customerCode,
      sellerUserId,
      status: "SENT_TO_ERP",
      erpOrderNumber,
      totalCents: items.reduce(
        (sum, { subtotalCents }) => sum + subtotalCents,
        0,
      ),
      items: {
        create: items.map(({ productCode, subtotalCents }) => ({
          productCode,
          quantity: 1,
          unitPriceCents: subtotalCents,
          subtotalCents,
        })),
      },
    },
  });
}

const byIssue = (rows: IssuedReceivable[]) =>
  [...rows].sort(
    (a, b) =>
      a.issuedAt.getTime() - b.issuedAt.getTime() ||
      a.amountCents - b.amountCents,
  );

/** Receivables by amount, each with its items by product code. */
const byAmount = (rows: AllocatableReceivable[]) =>
  [...rows]
    .sort((a, b) => a.amountCents - b.amountCents)
    .map((row) => ({
      ...row,
      items: [...row.items].sort((a, b) =>
        a.productCode < b.productCode ? -1 : 1,
      ),
    }));

beforeAll(async () => {
  postgres = await startPostgres(
    "f15_monthly_revenue_test",
    process.env.F15_MONTHLY_REVENUE_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  repository = new PrismaDashboardRepository(db());
  sellerUserId = (
    await db().user.create({
      data: {
        name: "Ana Souza",
        email: "f15-seller@example.test",
        passwordHash: "unused",
        role: "SELLER",
        sellerCode: "Ana Souza",
      },
    })
  ).id;
  await product("P-CABO", "Cabos");
  await product("P-DISJ", "Disjuntores");
  await product("P-TOM", "Tomadas");
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F15 / US-015 / RN-17 monthly revenue repository", () => {
  it("has no receivables and no last sync on an empty database", async () => {
    expect(
      await repository.readMonthlyRevenue(months("2025-01", "2026-12")),
    ).toEqual({ receivables: [], lastSyncAt: null });
  });

  it("reads the receivables that count as revenue in the range, with their issue instant", async () => {
    await customer("L-ANA", "Ana Souza");
    // 2026-08-31 23:30 in Recife is already September in UTC.
    await receivable({
      customerCode: "L-ANA",
      amountCents: 500,
      issuedAt: new Date("2026-09-01T02:30:00.000Z"),
      source: "SPREADSHEET",
      status: "PAID",
    });
    await receivable({
      customerCode: "L-ANA",
      amountCents: 1_000,
      issuedAt: recifeMidnight("2026-09-10"),
      source: "SPREADSHEET",
      status: "PAID",
    });
    await receivable({
      customerCode: "L-ANA",
      amountCents: 4_000,
      issuedAt: recifeMidnight("2026-10-01"),
      status: "OVERDUE",
    });
    // Wrong source for the date: neither counts (RN-17).
    await receivable({
      customerCode: "L-ANA",
      amountCents: 20_000,
      issuedAt: recifeMidnight("2026-10-02"),
      source: "SPREADSHEET",
    });
    await receivable({
      customerCode: "L-ANA",
      amountCents: 300_000,
      issuedAt: recifeMidnight("2026-09-30"),
    });
    // Outside the range: before August and from November on.
    await receivable({
      customerCode: "L-ANA",
      amountCents: 7,
      issuedAt: new Date("2026-08-01T02:59:00.000Z"),
      source: "SPREADSHEET",
    });
    await receivable({
      customerCode: "L-ANA",
      amountCents: 9,
      issuedAt: recifeMidnight("2026-11-01"),
    });

    const snapshot = await repository.readMonthlyRevenue(
      months("2026-08", "2026-10"),
    );
    expect(byIssue(snapshot.receivables)).toEqual([
      { issuedAt: new Date("2026-09-01T02:30:00.000Z"), amountCents: 500 },
      { issuedAt: recifeMidnight("2026-09-10"), amountCents: 1_000 },
      { issuedAt: recifeMidnight("2026-10-01"), amountCents: 4_000 },
    ]);
  });

  it("counts an October receivable once when the ERP holds it", async () => {
    await customer("L-OCT", "Ana Souza");
    const number = await receivable({
      customerCode: "L-OCT",
      amountCents: 80_000,
      issuedAt: recifeMidnight("2026-10-06"),
    });
    // The history load discards the spreadsheet copy of a number the ERP holds.
    await expect(
      db().receivable.create({
        data: {
          number,
          customerCode: "L-OCT",
          installment: "1/1",
          amountCents: 80_000,
          issuedAt: recifeMidnight("2026-10-06"),
          dueAt: recifeMidnight("2026-11-05"),
          status: "OPEN",
          source: "SPREADSHEET",
        },
      }),
    ).rejects.toThrow();

    const snapshot = await repository.readMonthlyRevenue(months("2026-10"));
    expect(
      snapshot.receivables.filter(({ amountCents }) => amountCents === 80_000),
    ).toHaveLength(1);
  });

  it("never counts more in the weeks inside a month than in the month", async () => {
    const monthTotal = (
      await repository.readMonthlyRevenue(months("2026-10"))
    ).receivables.reduce((sum, { amountCents }) => sum + amountCents, 0);
    let weeksTotal = 0;
    // The Monday-to-Sunday weeks that lie fully inside October 2026.
    for (const monday of ["2026-10-05", "2026-10-12", "2026-10-19"]) {
      const from = recifeMidnight(monday);
      const to = new Date(from.getTime() + 7 * 86_400_000);
      const { current } = await repository.readWeeklyRevenue(
        { from, to },
        { from, to },
      );
      weeksTotal += current.reduce(
        (sum, { totalCents }) => sum + totalCents,
        0,
      );
    }
    expect(weeksTotal).toBe(80_000);
    expect(weeksTotal).toBeLessThanOrEqual(monthTotal);
  });

  it("reports the end of the last successful ERP receivables sync", async () => {
    await db().syncRun.createMany({
      data: [
        {
          type: "ERP_SYNC",
          entity: "receivables",
          startedAt: new Date("2026-12-04T11:59:00.000Z"),
          finishedAt: new Date("2026-12-04T12:00:00.000Z"),
          result: "SUCCESS",
        },
        {
          type: "ERP_SYNC",
          entity: "receivables",
          startedAt: new Date("2026-12-04T12:59:00.000Z"),
          finishedAt: new Date("2026-12-04T13:00:00.000Z"),
          result: "FAILURE",
        },
      ],
    });
    const snapshot = await repository.readMonthlyRevenue(months("2026-10"));
    expect(snapshot.lastSyncAt).toEqual(new Date("2026-12-04T12:00:00.000Z"));
  });
});

describe("F15 / US-015 month receivables with their origin order items", () => {
  beforeAll(async () => {
    await customer("D-ANA", "Ana Souza");
    await customer("D-BRUNO", "Bruno Lima");
    await customer("D-MOVED", "Carla Dias");
  });

  it("returns an empty month", async () => {
    expect(await repository.readMonthReceivables(months("2025-02"))).toEqual(
      [],
    );
  });

  it("splits spreadsheet receivables over their own customer's invoiced legacy lines", async () => {
    // Order 500: two invoiced lines and a cancelled one.
    await legacyLine(500, "D-ANA", "P-CABO", 3_000);
    await legacyLine(500, "D-ANA", "P-DISJ", 7_000);
    await legacyLine(500, "D-ANA", "P-TOM", 5_000, "CANCELLED");
    await receivable({
      customerCode: "D-ANA",
      amountCents: 10_000,
      issuedAt: recifeMidnight("2025-03-10"),
      source: "SPREADSHEET",
      status: "PAID",
      legacyOrderNumber: 500,
    });
    // Order 501: only cancelled lines.
    await legacyLine(501, "D-ANA", "P-CABO", 2_000, "CANCELLED");
    await receivable({
      customerCode: "D-ANA",
      amountCents: 2_000,
      issuedAt: recifeMidnight("2025-03-11"),
      source: "SPREADSHEET",
      legacyOrderNumber: 501,
    });
    // Order 502 belongs to another customer.
    await legacyLine(502, "D-BRUNO", "P-TOM", 4_000);
    await receivable({
      customerCode: "D-ANA",
      amountCents: 3_000,
      issuedAt: recifeMidnight("2025-03-12"),
      source: "SPREADSHEET",
      legacyOrderNumber: 502,
    });
    // No order number at all.
    await receivable({
      customerCode: "D-BRUNO",
      amountCents: 4_000,
      issuedAt: recifeMidnight("2025-03-31"),
      source: "SPREADSHEET",
    });
    // An ERP receivable before 2026-10-01 does not count (RN-17).
    await receivable({
      customerCode: "D-ANA",
      amountCents: 99_000,
      issuedAt: recifeMidnight("2025-03-15"),
      legacyOrderNumber: 500,
    });

    expect(
      byAmount(await repository.readMonthReceivables(months("2025-03"))),
    ).toEqual([
      { amountCents: 2_000, sellerCode: "Ana Souza", items: [] },
      { amountCents: 3_000, sellerCode: "Ana Souza", items: [] },
      { amountCents: 4_000, sellerCode: "Bruno Lima", items: [] },
      {
        amountCents: 10_000,
        sellerCode: "Ana Souza",
        items: [
          { productCode: "P-CABO", category: "Cabos", valueCents: 3_000 },
          {
            productCode: "P-DISJ",
            category: "Disjuntores",
            valueCents: 7_000,
          },
        ],
      },
    ]);
  });

  it("splits ERP receivables only over the portal order of the same number and customer", async () => {
    await portalOrder("D-ANA", 44_001, [
      { productCode: "P-CABO", subtotalCents: 2_000 },
      { productCode: "P-TOM", subtotalCents: 8_000 },
    ]);
    const issuedAt = recifeMidnight("2026-11-10");
    // Installment of the portal order.
    await receivable({
      customerCode: "D-ANA",
      amountCents: 5_000,
      issuedAt,
      erpOrderNumber: 44_001,
    });
    // Same ERP number, another customer: the portal order is not theirs.
    await receivable({
      customerCode: "D-BRUNO",
      amountCents: 6_000,
      issuedAt,
      erpOrderNumber: 44_001,
    });
    // The ERP number equals a legacy order number of the same customer, and no
    // portal order has it: the legacy lines are never used for ERP receivables.
    await legacyLine(44_002, "D-ANA", "P-DISJ", 1_000);
    await receivable({
      customerCode: "D-ANA",
      amountCents: 7_000,
      issuedAt,
      erpOrderNumber: 44_002,
    });
    // ERP receivable without an order number.
    await receivable({
      customerCode: "D-BRUNO",
      amountCents: 8_000,
      issuedAt,
    });
    // A spreadsheet receivable after 2026-10-01 does not count (RN-17).
    await receivable({
      customerCode: "D-ANA",
      amountCents: 77_000,
      issuedAt,
      source: "SPREADSHEET",
      legacyOrderNumber: 500,
    });

    expect(
      byAmount(await repository.readMonthReceivables(months("2026-11"))),
    ).toEqual([
      // Issued on 2026-11-01 00:00 Recife by the monthly list test above.
      { amountCents: 9, sellerCode: "Ana Souza", items: [] },
      {
        amountCents: 5_000,
        sellerCode: "Ana Souza",
        items: [
          { productCode: "P-CABO", category: "Cabos", valueCents: 2_000 },
          { productCode: "P-TOM", category: "Tomadas", valueCents: 8_000 },
        ],
      },
      { amountCents: 6_000, sellerCode: "Bruno Lima", items: [] },
      { amountCents: 7_000, sellerCode: "Ana Souza", items: [] },
      { amountCents: 8_000, sellerCode: "Bruno Lima", items: [] },
    ]);
  });

  it("attributes past receivables to the customer's current seller", async () => {
    await receivable({
      customerCode: "D-MOVED",
      amountCents: 1_500,
      issuedAt: recifeMidnight("2026-12-01"),
    });
    await db().customer.update({
      where: { code: "D-MOVED" },
      data: { sellerCode: "Ana Souza" },
    });

    expect(await repository.readMonthReceivables(months("2026-12"))).toEqual([
      { amountCents: 1_500, sellerCode: "Ana Souza", items: [] },
    ]);
  });

  it("uses the current product category", async () => {
    await db().product.update({
      where: { code: "P-CABO" },
      data: { category: "Fios e cabos" },
    });
    const [allocated] = (
      await repository.readMonthReceivables(months("2026-11"))
    ).filter(({ amountCents }) => amountCents === 5_000);
    expect(allocated?.items).toEqual(
      expect.arrayContaining([
        { productCode: "P-CABO", category: "Fios e cabos", valueCents: 2_000 },
      ]),
    );
    await db().product.update({
      where: { code: "P-CABO" },
      data: { category: "Cabos" },
    });
  });
});
