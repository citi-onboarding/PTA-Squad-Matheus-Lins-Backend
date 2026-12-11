import { describe, expect, it } from "vitest";

import { UNCATEGORIZED } from "./dashboard.allocation.js";
import type { AllocationItem } from "./dashboard.allocation.js";
import type {
  AllocatableReceivable,
  CustomerRevenue,
  DashboardRepository,
  IssuedReceivable,
  OverdueReceivable,
  TimeRange,
} from "./dashboard.repository.js";
import { DashboardService } from "./dashboard.service.js";

const NOW = new Date("2026-12-04T15:00:00.000Z");
const LAST_SYNC = new Date("2026-12-04T12:00:00.000Z");

/** Recife midnight of a civil date. */
const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);

function revenue(
  customerCode: string,
  sellerCode: string,
  state: string,
  totalCents: number,
): CustomerRevenue {
  return { customerCode, sellerCode, state, totalCents };
}

function overdue(
  customerCode: string,
  amountCents: number,
  dueDate: string,
  sellerCode = "Ana Souza",
): OverdueReceivable {
  return {
    customerCode,
    legalName: `Company ${customerCode}`,
    sellerCode,
    amountCents,
    dueAt: recifeMidnight(dueDate),
  };
}

/** In-memory stand-in for the database; it records what the service asked for. */
class FakeDashboardRepository implements DashboardRepository {
  readonly revenueCalls: { current: TimeRange; previous: TimeRange }[] = [];
  readonly overdueCalls: (string | undefined)[] = [];
  readonly monthlyCalls: TimeRange[] = [];
  readonly monthCalls: TimeRange[] = [];

  constructor(
    private readonly data: {
      current?: CustomerRevenue[];
      previous?: CustomerRevenue[];
      lastSyncAt?: Date | null;
      overdue?: OverdueReceivable[];
      issued?: IssuedReceivable[];
      month?: AllocatableReceivable[];
    } = {},
  ) {}

  readWeeklyRevenue(current: TimeRange, previous: TimeRange) {
    this.revenueCalls.push({ current, previous });
    return Promise.resolve({
      current: this.data.current ?? [],
      previous: this.data.previous ?? [],
      lastSyncAt: this.data.lastSyncAt ?? null,
    });
  }

  listOverdueReceivables(sellerCode: string | undefined) {
    this.overdueCalls.push(sellerCode);
    return Promise.resolve(this.data.overdue ?? []);
  }

  readMonthlyRevenue(range: TimeRange) {
    this.monthlyCalls.push(range);
    return Promise.resolve({
      receivables: this.data.issued ?? [],
      lastSyncAt: this.data.lastSyncAt ?? null,
    });
  }

  readMonthReceivables(range: TimeRange) {
    this.monthCalls.push(range);
    return Promise.resolve(this.data.month ?? []);
  }
}

function weeklyRevenueOf(
  data: ConstructorParameters<typeof FakeDashboardRepository>[0],
  week: string | undefined = "2026-11-30",
) {
  return new DashboardService(new FakeDashboardRepository(data)).weeklyRevenue(
    week,
    NOW,
  );
}

describe("F13 / US-013 / RN-17 weekly revenue", () => {
  it("reads the requested week and the previous one", async () => {
    const repository = new FakeDashboardRepository();
    await new DashboardService(repository).weeklyRevenue("2026-12-03", NOW);
    expect(repository.revenueCalls).toEqual([
      {
        current: {
          from: recifeMidnight("2026-11-30"),
          to: recifeMidnight("2026-12-07"),
        },
        previous: {
          from: recifeMidnight("2026-11-23"),
          to: recifeMidnight("2026-11-30"),
        },
      },
    ]);
  });

  it("reads the current Recife week when no week is given", async () => {
    const result = await weeklyRevenueOf({}, undefined);
    expect(result.weekStart).toBe("2026-11-30");
    expect(result.weekEnd).toBe("2026-12-06");
  });

  it("compares the week with the previous one", async () => {
    const result = await weeklyRevenueOf({
      current: [
        revenue("C0001", "Ana Souza", "PE", 100_000),
        revenue("C0002", "Ana Souza", "PE", 50_000),
      ],
      previous: [revenue("C0001", "Ana Souza", "PE", 120_000)],
      lastSyncAt: LAST_SYNC,
    });
    expect(result).toMatchObject({
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
      totalCents: 150_000,
      previousTotalCents: 120_000,
      variationCents: 30_000,
      variationPercent: 25,
      lastSyncAt: LAST_SYNC,
    });
  });

  it("reports a fall with one decimal place", async () => {
    const result = await weeklyRevenueOf({
      current: [revenue("C0001", "Ana Souza", "PE", 20_000)],
      previous: [revenue("C0001", "Ana Souza", "PE", 30_000)],
    });
    expect(result.variationCents).toBe(-10_000);
    expect(result.variationPercent).toBe(-33.3);
  });

  it.each([
    [2_667, 33.4],
    [1_333, -33.4],
  ])(
    "rounds half away from zero (%i cents against 2000)",
    async (current, percent) => {
      const result = await weeklyRevenueOf({
        current: [revenue("C0001", "Ana Souza", "PE", current)],
        previous: [revenue("C0001", "Ana Souza", "PE", 2_000)],
      });
      expect(result.variationPercent).toBe(percent);
    },
  );

  it("has no percentage when the previous week had no revenue", async () => {
    const result = await weeklyRevenueOf({
      current: [revenue("C0001", "Ana Souza", "PE", 50_000)],
    });
    expect(result.previousTotalCents).toBe(0);
    expect(result.variationCents).toBe(50_000);
    expect(result.variationPercent).toBeNull();
  });

  it("returns an empty week", async () => {
    expect(await weeklyRevenueOf({})).toEqual({
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
      totalCents: 0,
      previousTotalCents: 0,
      variationCents: 0,
      variationPercent: null,
      bySeller: [],
      byState: [],
      lastSyncAt: null,
    });
  });

  it("breaks the week down by current seller and state", async () => {
    const result = await weeklyRevenueOf({
      current: [
        revenue("C0001", "Ana Souza", "PE", 30_000),
        revenue("C0002", "Bruno Lima", "PB", 50_000),
        revenue("C0003", "Bruno Lima", "PE", 20_000),
      ],
    });
    expect(result.bySeller).toEqual([
      {
        sellerCode: "Bruno Lima",
        sellerName: "Bruno Lima",
        totalCents: 70_000,
      },
      { sellerCode: "Ana Souza", sellerName: "Ana Souza", totalCents: 30_000 },
    ]);
    expect(result.byState).toEqual([
      { state: "PB", totalCents: 50_000 },
      { state: "PE", totalCents: 50_000 },
    ]);
    const sum = (items: { totalCents: number }[]) =>
      items.reduce((total, { totalCents }) => total + totalCents, 0);
    expect(sum(result.bySeller)).toBe(result.totalCents);
    expect(sum(result.byState)).toBe(result.totalCents);
  });

  it("breaks ties by seller code and leaves out groups without revenue", async () => {
    const result = await weeklyRevenueOf({
      current: [
        revenue("C0001", "Carla Dias", "RN", 10_000),
        revenue("C0002", "Ana Souza", "AL", 10_000),
        revenue("C0003", "Bruno Lima", "PB", 0),
      ],
    });
    expect(result.bySeller.map(({ sellerCode }) => sellerCode)).toEqual([
      "Ana Souza",
      "Carla Dias",
    ]);
    expect(result.byState.map(({ state }) => state)).toEqual(["AL", "RN"]);
  });
});

describe("F14 / US-014 / RN-01 overdue customers", () => {
  function overdueCustomersOf(
    receivables: OverdueReceivable[],
    sellerCode?: string,
  ) {
    return new DashboardService(
      new FakeDashboardRepository({ overdue: receivables }),
    ).overdueCustomers(sellerCode, NOW);
  }

  it("totals each customer's overdue receivables", async () => {
    expect(
      await overdueCustomersOf([
        overdue("C0001", 10_000, "2026-11-29"),
        overdue("C0001", 25_000, "2026-11-22"),
      ]),
    ).toEqual([
      {
        code: "C0001",
        legalName: "Company C0001",
        sellerCode: "Ana Souza",
        sellerName: "Ana Souza",
        overdueCents: 35_000,
        maxDaysLate: 12,
        overdueCount: 2,
      },
    ]);
  });

  it("lists the largest delay first", async () => {
    const result = await overdueCustomersOf([
      overdue("C0001", 10_000, "2026-11-24"),
      overdue("C0002", 10_000, "2026-10-25"),
    ]);
    expect(result.map(({ code, maxDaysLate }) => [code, maxDaysLate])).toEqual([
      ["C0002", 40],
      ["C0001", 10],
    ]);
  });

  it("breaks ties by overdue amount and then by code", async () => {
    const result = await overdueCustomersOf([
      overdue("C0003", 10_000, "2026-11-24"),
      overdue("C0001", 10_000, "2026-11-24"),
      overdue("C0002", 90_000, "2026-11-24"),
    ]);
    expect(result.map(({ code }) => code)).toEqual(["C0002", "C0001", "C0003"]);
  });

  it("never reports negative days late", async () => {
    const [customer] = await overdueCustomersOf([
      overdue("C0001", 10_000, "2026-12-10"),
    ]);
    expect(customer?.maxDaysLate).toBe(0);
  });

  it("returns an empty list when nobody is late", async () => {
    expect(await overdueCustomersOf([])).toEqual([]);
  });

  it.each([["Ana Souza"], [undefined]])(
    "asks the repository for the portfolio %j",
    async (sellerCode) => {
      const repository = new FakeDashboardRepository();
      await new DashboardService(repository).overdueCustomers(sellerCode, NOW);
      expect(repository.overdueCalls).toEqual([sellerCode]);
    },
  );
});

function issued(issuedAt: string, amountCents: number): IssuedReceivable {
  return { issuedAt: new Date(issuedAt), amountCents };
}

function line(
  productCode: string,
  category: string,
  valueCents: number,
): AllocationItem {
  return { productCode, category, valueCents };
}

function monthReceivable(
  sellerCode: string,
  amountCents: number,
  items: AllocationItem[] = [],
): AllocatableReceivable {
  return { sellerCode, amountCents, items };
}

function monthlyRevenueOf(
  data: ConstructorParameters<typeof FakeDashboardRepository>[0],
  from = "2026-08",
  to = "2026-11",
) {
  return new DashboardService(new FakeDashboardRepository(data)).monthlyRevenue(
    from,
    to,
  );
}

function monthRevenueOf(month: AllocatableReceivable[], value = "2026-10") {
  return new DashboardService(
    new FakeDashboardRepository({ month }),
  ).monthRevenue(value);
}

const sum = (rows: readonly { totalCents: number }[]) =>
  rows.reduce((total, { totalCents }) => total + totalCents, 0);

describe("F15 / US-015 / RN-17 monthly revenue", () => {
  it("reads the receivables from the first month start to the end of the last month", async () => {
    const repository = new FakeDashboardRepository();
    await new DashboardService(repository).monthlyRevenue("2026-08", "2026-11");
    expect(repository.monthlyCalls).toEqual([
      {
        from: recifeMidnight("2026-08-01"),
        to: recifeMidnight("2026-12-01"),
      },
    ]);
  });

  it("sums each month in Recife time, fills months without revenue, and gives each month its source", async () => {
    const result = await monthlyRevenueOf({
      issued: [
        issued("2026-08-10T15:00:00.000Z", 1_000),
        // 2026-08-31 23:30 in Recife.
        issued("2026-09-01T02:30:00.000Z", 500),
        issued("2026-10-20T15:00:00.000Z", 300),
        issued("2026-10-05T15:00:00.000Z", 2_000),
      ],
    });
    expect(result.months).toEqual([
      { month: "2026-08", totalCents: 1_500, source: "SPREADSHEET" },
      { month: "2026-09", totalCents: 0, source: "SPREADSHEET" },
      { month: "2026-10", totalCents: 2_300, source: "ERP" },
      { month: "2026-11", totalCents: 0, source: "ERP" },
    ]);
  });

  it("lists every month of the default history range", async () => {
    const result = await monthlyRevenueOf({}, "2025-01", "2026-12");
    expect(result.months).toHaveLength(24);
    expect(result.months.every(({ totalCents }) => totalCents === 0)).toBe(
      true,
    );
  });

  it("passes the last synchronization through", async () => {
    expect((await monthlyRevenueOf({ lastSyncAt: LAST_SYNC })).lastSyncAt).toBe(
      LAST_SYNC,
    );
    expect((await monthlyRevenueOf({})).lastSyncAt).toBeNull();
  });
});

describe("F15 / US-015 / RN-17 revenue of one month by seller and category", () => {
  it("reads the receivables of the requested month", async () => {
    const repository = new FakeDashboardRepository();
    await new DashboardService(repository).monthRevenue("2026-12");
    expect(repository.monthCalls).toEqual([
      {
        from: recifeMidnight("2026-12-01"),
        to: recifeMidnight("2027-01-01"),
      },
    ]);
  });

  it("breaks the month down by current seller and by category, both adding up to the total", async () => {
    const result = await monthRevenueOf([
      monthReceivable("Bruno Lima", 10_000, [
        line("P1", "Cabos", 3_000),
        line("P2", "Disjuntores", 7_000),
      ]),
      monthReceivable("Ana Souza", 4_000, [line("P3", "Cabos", 1_000)]),
      monthReceivable("Bruno Lima", 2_500),
    ]);
    expect(result).toEqual({
      month: "2026-10",
      totalCents: 16_500,
      bySeller: [
        {
          sellerCode: "Bruno Lima",
          sellerName: "Bruno Lima",
          totalCents: 12_500,
        },
        { sellerCode: "Ana Souza", sellerName: "Ana Souza", totalCents: 4_000 },
      ],
      byCategory: [
        { category: "Cabos", totalCents: 7_000 },
        { category: "Disjuntores", totalCents: 7_000 },
        { category: UNCATEGORIZED, totalCents: 2_500 },
      ],
    });
    expect(sum(result.bySeller)).toBe(result.totalCents);
    expect(sum(result.byCategory)).toBe(result.totalCents);
  });

  it("allocates each receivable with the remainder on its largest item", async () => {
    const result = await monthRevenueOf([
      monthReceivable("Ana Souza", 10, [
        line("P1", "Cabos", 200),
        line("P2", "Disjuntores", 100),
        line("P3", "Tomadas", 100),
      ]),
      monthReceivable("Ana Souza", 10, [
        line("P1", "Cabos", 200),
        line("P2", "Disjuntores", 100),
        line("P3", "Tomadas", 100),
      ]),
    ]);
    expect(result.byCategory).toEqual([
      { category: "Cabos", totalCents: 12 },
      { category: "Disjuntores", totalCents: 4 },
      { category: "Tomadas", totalCents: 4 },
    ]);
  });

  it("groups every receivable without items under one no-category entry", async () => {
    const result = await monthRevenueOf([
      monthReceivable("Ana Souza", 1_000),
      monthReceivable("Bruno Lima", 2_000),
    ]);
    expect(result.byCategory).toEqual([
      { category: UNCATEGORIZED, totalCents: 3_000 },
    ]);
  });

  it("breaks ties by seller code and category and leaves out groups without revenue", async () => {
    const result = await monthRevenueOf([
      monthReceivable("Carla Dias", 5_000, [line("P2", "Tomadas", 1)]),
      monthReceivable("Ana Souza", 5_000, [line("P1", "Cabos", 1)]),
      monthReceivable("Bruno Lima", 0, [line("P3", "Disjuntores", 1)]),
    ]);
    expect(result.bySeller.map(({ sellerCode }) => sellerCode)).toEqual([
      "Ana Souza",
      "Carla Dias",
    ]);
    expect(result.byCategory.map(({ category }) => category)).toEqual([
      "Cabos",
      "Tomadas",
    ]);
  });

  it("returns an empty month", async () => {
    expect(await monthRevenueOf([], "2026-11")).toEqual({
      month: "2026-11",
      totalCents: 0,
      bySeller: [],
      byCategory: [],
    });
  });
});
