import { describe, expect, it } from "vitest";

import type {
  CustomerRevenue,
  DashboardRepository,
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

  constructor(
    private readonly data: {
      current?: CustomerRevenue[];
      previous?: CustomerRevenue[];
      lastSyncAt?: Date | null;
      overdue?: OverdueReceivable[];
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
