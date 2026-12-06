import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import type {
  CustomerStatus,
  ReceivableSource,
  ReceivableStatus,
} from "../../shared/database/generated/enums.js";
import type { CustomerRevenue, TimeRange } from "./dashboard.repository.js";
import { PrismaDashboardRepository } from "./dashboard.repository.js";

const AT = new Date("2026-12-04T15:00:00.000Z");

/** Recife midnight of a civil date, as the ERP sync and the history load store it. */
const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

/** The Monday-to-Sunday week that starts on `monday`. */
function week(monday: string): TimeRange {
  const from = recifeMidnight(monday);
  return { from, to: new Date(from.getTime() + 7 * 86_400_000) };
}

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let repository: PrismaDashboardRepository;
let nextNumber = 100_000;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

async function customer(
  code: string,
  sellerCode: string,
  state: string,
  status: CustomerStatus = "ACTIVE",
) {
  await db().customer.create({
    data: {
      code,
      legalName: `Customer ${code}`,
      cnpj: "23775684000107",
      city: "Recife",
      state,
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode,
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status,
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
  dueAt = new Date(issuedAt.getTime() + 30 * 86_400_000),
}: {
  customerCode: string;
  amountCents: number;
  issuedAt: Date;
  source?: ReceivableSource;
  status?: ReceivableStatus;
  dueAt?: Date;
}) {
  nextNumber += 1;
  await db().receivable.create({
    data: {
      number: nextNumber,
      customerCode,
      installment: "1/1",
      amountCents,
      issuedAt,
      dueAt,
      status,
      source,
      erpUpdatedAt: source === "ERP" ? AT : null,
    },
  });
  return nextNumber;
}

const byCustomer = (rows: CustomerRevenue[]) =>
  [...rows].sort((a, b) => a.customerCode.localeCompare(b.customerCode));

beforeAll(async () => {
  postgres = await startPostgres(
    "f13_dashboard_test",
    process.env.F13_DASHBOARD_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  repository = new PrismaDashboardRepository(db());
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F13 / US-013 / RN-17 weekly revenue repository", () => {
  it("has no last sync before any successful receivables run", async () => {
    const snapshot = await repository.readWeeklyRevenue(
      week("2026-11-30"),
      week("2026-11-23"),
    );
    expect(snapshot).toEqual({ current: [], previous: [], lastSyncAt: null });
  });

  it("sums the receivables issued in each week per customer, with the current seller and state", async () => {
    await customer("W-ANA", "Ana Souza", "PE");
    await customer("W-BRUNO", "Bruno Lima", "PB");
    await customer("W-NEXT", "Bruno Lima", "PE");
    await receivable({
      customerCode: "W-ANA",
      amountCents: 100_000,
      issuedAt: recifeMidnight("2026-11-30"),
      status: "PAID",
    });
    await receivable({
      customerCode: "W-ANA",
      amountCents: 50_000,
      issuedAt: recifeMidnight("2026-12-04"),
      status: "OPEN",
    });
    await receivable({
      customerCode: "W-BRUNO",
      amountCents: 70_000,
      issuedAt: recifeMidnight("2026-11-23"),
      status: "OVERDUE",
    });
    // Sunday 23:30 in Recife is already Monday in UTC.
    await receivable({
      customerCode: "W-BRUNO",
      amountCents: 20_000,
      issuedAt: new Date("2026-12-07T02:30:00.000Z"),
    });
    // Monday 00:00 in Recife starts the next week.
    await receivable({
      customerCode: "W-NEXT",
      amountCents: 9_999,
      issuedAt: recifeMidnight("2026-12-07"),
    });

    const snapshot = await repository.readWeeklyRevenue(
      week("2026-11-30"),
      week("2026-11-23"),
    );
    expect(byCustomer(snapshot.current)).toEqual([
      {
        customerCode: "W-ANA",
        sellerCode: "Ana Souza",
        state: "PE",
        totalCents: 150_000,
      },
      {
        customerCode: "W-BRUNO",
        sellerCode: "Bruno Lima",
        state: "PB",
        totalCents: 20_000,
      },
    ]);
    expect(snapshot.previous).toEqual([
      {
        customerCode: "W-BRUNO",
        sellerCode: "Bruno Lima",
        state: "PB",
        totalCents: 70_000,
      },
    ]);
  });

  it("uses the current portfolio for past receivables", async () => {
    await customer("W-MOVED", "Carla Dias", "RN");
    await receivable({
      customerCode: "W-MOVED",
      amountCents: 30_000,
      issuedAt: recifeMidnight("2026-11-09"),
    });
    await db().customer.update({
      where: { code: "W-MOVED" },
      data: { sellerCode: "Ana Souza", state: "AL" },
    });

    const snapshot = await repository.readWeeklyRevenue(
      week("2026-11-09"),
      week("2026-11-02"),
    );
    expect(snapshot.current).toEqual([
      {
        customerCode: "W-MOVED",
        sellerCode: "Ana Souza",
        state: "AL",
        totalCents: 30_000,
      },
    ]);
  });

  it("counts spreadsheet receivables before 2026-10-01 and ERP receivables from then on", async () => {
    await customer("W-CUT", "Ana Souza", "PE");
    // The week of 2026-09-28 crosses the ERP start date.
    await receivable({
      customerCode: "W-CUT",
      amountCents: 1_000,
      issuedAt: recifeMidnight("2026-09-29"),
      source: "SPREADSHEET",
      status: "PAID",
    });
    await receivable({
      customerCode: "W-CUT",
      amountCents: 20_000,
      issuedAt: recifeMidnight("2026-10-02"),
      source: "SPREADSHEET",
    });
    await receivable({
      customerCode: "W-CUT",
      amountCents: 300_000,
      issuedAt: recifeMidnight("2026-09-30"),
      source: "ERP",
    });
    await receivable({
      customerCode: "W-CUT",
      amountCents: 4_000,
      issuedAt: recifeMidnight("2026-10-01"),
      source: "ERP",
    });
    // The week before holds only spreadsheet history.
    await receivable({
      customerCode: "W-CUT",
      amountCents: 500,
      issuedAt: recifeMidnight("2026-09-22"),
      source: "SPREADSHEET",
      status: "PAID",
    });

    const snapshot = await repository.readWeeklyRevenue(
      week("2026-09-28"),
      week("2026-09-21"),
    );
    expect(snapshot.current).toEqual([
      expect.objectContaining({ customerCode: "W-CUT", totalCents: 5_000 }),
    ]);
    expect(snapshot.previous).toEqual([
      expect.objectContaining({ customerCode: "W-CUT", totalCents: 500 }),
    ]);
  });

  it("counts an October receivable once when the ERP holds it", async () => {
    await customer("W-OCT", "Ana Souza", "PE");
    // The history load discards the spreadsheet copy of a number the ERP
    // holds, so only the ERP row is stored.
    const number = await receivable({
      customerCode: "W-OCT",
      amountCents: 80_000,
      issuedAt: recifeMidnight("2026-10-06"),
      source: "ERP",
    });
    await expect(
      db().receivable.create({
        data: {
          number,
          customerCode: "W-OCT",
          installment: "1/1",
          amountCents: 80_000,
          issuedAt: recifeMidnight("2026-10-06"),
          dueAt: recifeMidnight("2026-11-05"),
          status: "OPEN",
          source: "SPREADSHEET",
        },
      }),
    ).rejects.toThrow();

    const snapshot = await repository.readWeeklyRevenue(
      week("2026-10-05"),
      week("2026-09-28"),
    );
    expect(snapshot.current).toEqual([
      expect.objectContaining({ customerCode: "W-OCT", totalCents: 80_000 }),
    ]);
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
        {
          type: "ERP_SYNC",
          entity: "receivables",
          startedAt: new Date("2026-12-04T15:00:00.000Z"),
          result: "RUNNING",
        },
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: new Date("2026-12-04T13:59:00.000Z"),
          finishedAt: new Date("2026-12-04T14:00:00.000Z"),
          result: "SUCCESS",
        },
        {
          type: "HISTORY_LOAD",
          entity: "receivables",
          startedAt: new Date("2026-12-04T14:29:00.000Z"),
          finishedAt: new Date("2026-12-04T14:30:00.000Z"),
          result: "SUCCESS",
        },
      ],
    });

    const snapshot = await repository.readWeeklyRevenue(
      week("2026-11-30"),
      week("2026-11-23"),
    );
    expect(snapshot.lastSyncAt).toEqual(new Date("2026-12-04T12:00:00.000Z"));
  });
});

describe("F14 / US-014 / RN-01 overdue receivables repository", () => {
  beforeAll(async () => {
    await customer("O-ANA", "Ana Souza", "PE");
    await customer("O-SHEET", "Ana Souza", "PE");
    await customer("O-BLOCKED", "Bruno Lima", "PB", "BLOCKED");
    const issuedAt = recifeMidnight("2026-10-20");
    await receivable({
      customerCode: "O-ANA",
      amountCents: 25_000,
      issuedAt,
      status: "OVERDUE",
      dueAt: recifeMidnight("2026-11-22"),
    });
    await receivable({
      customerCode: "O-ANA",
      amountCents: 90_000,
      issuedAt,
      status: "OPEN",
    });
    await receivable({
      customerCode: "O-ANA",
      amountCents: 70_000,
      issuedAt,
      status: "PAID",
    });
    await receivable({
      customerCode: "O-SHEET",
      amountCents: 60_000,
      issuedAt: recifeMidnight("2026-08-20"),
      source: "SPREADSHEET",
      status: "OVERDUE",
      dueAt: recifeMidnight("2026-09-20"),
    });
    await receivable({
      customerCode: "O-BLOCKED",
      amountCents: 40_000,
      issuedAt,
      status: "OVERDUE",
      dueAt: recifeMidnight("2026-11-01"),
    });
  });

  const anaOverdue = {
    customerCode: "O-ANA",
    legalName: "Customer O-ANA",
    sellerCode: "Ana Souza",
    amountCents: 25_000,
    dueAt: recifeMidnight("2026-11-22"),
  };
  const blockedOverdue = {
    customerCode: "O-BLOCKED",
    legalName: "Customer O-BLOCKED",
    sellerCode: "Bruno Lima",
    amountCents: 40_000,
    dueAt: recifeMidnight("2026-11-01"),
  };

  it("lists only overdue ERP receivables, blocked customers included", async () => {
    const rows = await repository.listOverdueReceivables(undefined);
    const ours = rows.filter(({ customerCode }) =>
      customerCode.startsWith("O-"),
    );
    expect(
      [...ours].sort((a, b) => a.customerCode.localeCompare(b.customerCode)),
    ).toEqual([anaOverdue, blockedOverdue]);
  });

  it("filters one portfolio by exact seller code", async () => {
    expect(await repository.listOverdueReceivables("Ana Souza")).toEqual([
      anaOverdue,
    ]);
    expect(await repository.listOverdueReceivables("ana souza")).toEqual([]);
    expect(await repository.listOverdueReceivables("Nobody")).toEqual([]);
  });
});
