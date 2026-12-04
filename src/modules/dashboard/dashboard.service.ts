import { daysOverdue } from "../../shared/customer-credit.js";
import type {
  CustomerRevenue,
  DashboardRepository,
  OverdueReceivable,
} from "./dashboard.repository.js";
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

/** Revenue per key, without zero groups, largest first, ties by key. */
function revenueTotalsBy(
  rows: readonly CustomerRevenue[],
  key: (row: CustomerRevenue) => string,
): [string, number][] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(key(row), (totals.get(key(row)) ?? 0) + row.totalCents);
  }
  return [...totals]
    .filter(([, totalCents]) => totalCents !== 0)
    .sort(([a, x], [b, y]) => y - x || compareText(a, b));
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

/** Weekly revenue (F13, US-013) and overdue customers (F14, US-014). */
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
}
