import { daysOverdue } from "../../shared/customer-credit.js";
import type {
  CustomerRevenue,
  DashboardRepository,
  OverdueReceivable,
} from "./dashboard.repository.js";
import { allocateReceivable } from "./dashboard.allocation.js";
import {
  monthOf,
  monthRange,
  monthSource,
  monthsBetween,
} from "./dashboard.month.js";
import type { RevenueSource } from "./dashboard.month.js";
import { resolveWeek } from "./dashboard.week.js";

export interface SellerRevenue {
  sellerCode: string;
  sellerName: string;
  totalCents: number;
}

export interface StateRevenue {
  state: string;
  totalCents: number;
}

export interface WeeklyRevenue {
  weekStart: string;
  weekEnd: string;
  totalCents: number;
  previousTotalCents: number;
  variationCents: number;
  variationPercent: number | null;
  bySeller: SellerRevenue[];
  byState: StateRevenue[];
  lastSyncAt: Date | null;
}

export interface MonthRevenue {
  month: string;
  totalCents: number;
  source: RevenueSource;
}

export interface MonthlyRevenue {
  months: MonthRevenue[];
  lastSyncAt: Date | null;
}

export interface CategoryRevenue {
  category: string;
  totalCents: number;
}

export interface MonthRevenueDetail {
  month: string;
  totalCents: number;
  bySeller: SellerRevenue[];
  byCategory: CategoryRevenue[];
}

export interface OverdueCustomer {
  code: string;
  legalName: string;
  sellerCode: string;
  sellerName: string;
  overdueCents: number;
  maxDaysLate: number;
  overdueCount: number;
}

const sumCents = (rows: readonly { totalCents: number }[]) =>
  rows.reduce((total, { totalCents }) => total + totalCents, 0);

/** Code-point order, independent of the server locale. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Adds `cents` to the total of `key`. */
function addTo(totals: Map<string, number>, key: string, cents: number) {
  totals.set(key, (totals.get(key) ?? 0) + cents);
}

/** Totals without zero groups, largest first, ties by key. */
function sortedTotals(totals: Map<string, number>): [string, number][] {
  return [...totals]
    .filter(([, totalCents]) => totalCents !== 0)
    .sort(([a, x], [b, y]) => y - x || compareText(a, b));
}

/** Revenue per key, without zero groups, largest first, ties by key. */
function revenueTotalsBy(
  rows: readonly CustomerRevenue[],
  key: (row: CustomerRevenue) => string,
): [string, number][] {
  const totals = new Map<string, number>();
  for (const row of rows) addTo(totals, key(row), row.totalCents);
  return sortedTotals(totals);
}

/** A customer entry for its first overdue receivable. */
function overdueCustomerOf(
  receivable: OverdueReceivable,
  days: number,
): OverdueCustomer {
  return {
    code: receivable.customerCode,
    legalName: receivable.legalName,
    // The ERP identifies a seller by name, so the code is the name.
    sellerCode: receivable.sellerCode,
    sellerName: receivable.sellerCode,
    overdueCents: receivable.amountCents,
    maxDaysLate: days,
    overdueCount: 1,
  };
}

/** Percentage with one decimal place, rounded half away from zero. */
function variationPercent(variationCents: number, previousCents: number) {
  if (previousCents === 0) return null;
  const tenths = (variationCents * 1000) / previousCents;
  return (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10;
}

/**
 * Weekly revenue (F13, US-013), overdue customers (F14, US-014), and monthly
 * revenue (F15, US-015).
 */
export class DashboardService {
  constructor(private readonly repository: DashboardRepository) {}

  async weeklyRevenue(
    week: string | undefined,
    now: Date,
  ): Promise<WeeklyRevenue> {
    const { current, previous } = resolveWeek(week, now);
    const snapshot = await this.repository.readWeeklyRevenue(
      { from: current.from, to: current.to },
      { from: previous.from, to: previous.to },
    );
    const totalCents = sumCents(snapshot.current);
    const previousTotalCents = sumCents(snapshot.previous);
    const variationCents = totalCents - previousTotalCents;
    return {
      weekStart: current.weekStart,
      weekEnd: current.weekEnd,
      totalCents,
      previousTotalCents,
      variationCents,
      variationPercent: variationPercent(variationCents, previousTotalCents),
      bySeller: revenueTotalsBy(snapshot.current, (row) => row.sellerCode).map(
        ([sellerCode, total]) => ({
          sellerCode,
          // The ERP identifies a seller by name, so the code is the name.
          sellerName: sellerCode,
          totalCents: total,
        }),
      ),
      byState: revenueTotalsBy(snapshot.current, (row) => row.state).map(
        ([state, total]) => ({ state, totalCents: total }),
      ),
      lastSyncAt: snapshot.lastSyncAt,
    };
  }

  async overdueCustomers(
    sellerCode: string | undefined,
    now: Date,
  ): Promise<OverdueCustomer[]> {
    const receivables =
      await this.repository.listOverdueReceivables(sellerCode);
    const customers = new Map<string, OverdueCustomer>();
    for (const receivable of receivables) {
      const days = daysOverdue(receivable.dueAt, now);
      const customer = customers.get(receivable.customerCode);
      if (!customer) {
        customers.set(
          receivable.customerCode,
          overdueCustomerOf(receivable, days),
        );
        continue;
      }
      customer.overdueCents += receivable.amountCents;
      customer.overdueCount += 1;
      customer.maxDaysLate = Math.max(customer.maxDaysLate, days);
    }
    return [...customers.values()].sort(
      (a, b) =>
        b.maxDaysLate - a.maxDaysLate ||
        b.overdueCents - a.overdueCents ||
        compareText(a.code, b.code),
    );
  }

  /** Revenue of every month from `from` to `to`, both included (F15). */
  async monthlyRevenue(from: string, to: string): Promise<MonthlyRevenue> {
    const snapshot = await this.repository.readMonthlyRevenue({
      from: monthRange(from).from,
      to: monthRange(to).to,
    });
    const totals = new Map<string, number>();
    for (const { issuedAt, amountCents } of snapshot.receivables) {
      addTo(totals, monthOf(issuedAt), amountCents);
    }
    return {
      months: monthsBetween(from, to).map((month) => ({
        month,
        totalCents: totals.get(month) ?? 0,
        source: monthSource(month),
      })),
      lastSyncAt: snapshot.lastSyncAt,
    };
  }

  /** Revenue of one month by seller and by category (F15). */
  async monthRevenue(month: string): Promise<MonthRevenueDetail> {
    const receivables = await this.repository.readMonthReceivables(
      monthRange(month),
    );
    const sellers = new Map<string, number>();
    const categories = new Map<string, number>();
    for (const { amountCents, sellerCode, items } of receivables) {
      addTo(sellers, sellerCode, amountCents);
      for (const share of allocateReceivable(amountCents, items))
        addTo(categories, share.category, share.cents);
    }
    return {
      month,
      totalCents: receivables.reduce(
        (total, { amountCents }) => total + amountCents,
        0,
      ),
      bySeller: sortedTotals(sellers).map(([sellerCode, totalCents]) => ({
        sellerCode,
        // The ERP identifies a seller by name, so the code is the name.
        sellerName: sellerCode,
        totalCents,
      })),
      byCategory: sortedTotals(categories).map(([category, totalCents]) => ({
        category,
        totalCents,
      })),
    };
  }
}
