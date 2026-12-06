import { overdueReceivableFilter } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import { ERP_HISTORY_START } from "../../shared/erp-history-start.js";

/** Revenue of one customer in a week, with the customer's current seller and state. */
export interface CustomerRevenue {
  customerCode: string;
  sellerCode: string;
  state: string;
  totalCents: number;
}

export interface TimeRange {
  /** Inclusive. */
  from: Date;
  /** Exclusive. */
  to: Date;
}

export interface WeeklyRevenueSnapshot {
  current: CustomerRevenue[];
  previous: CustomerRevenue[];
  /** End of the last successful ERP receivables synchronization. */
  lastSyncAt: Date | null;
}

/** One overdue ERP receivable with its customer. */
export interface OverdueReceivable {
  customerCode: string;
  legalName: string;
  sellerCode: string;
  amountCents: number;
  dueAt: Date;
}

export interface DashboardRepository {
  /** Revenue of both weeks (RN-17) and the last sync, read from one snapshot. */
  readWeeklyRevenue(
    current: TimeRange,
    previous: TimeRange,
  ): Promise<WeeklyRevenueSnapshot>;
  /** Overdue ERP receivables (ADR 0008), of one portfolio when `sellerCode` is given. */
  listOverdueReceivables(
    sellerCode: string | undefined,
  ): Promise<OverdueReceivable[]>;
}

const later = (a: Date, b: Date) => (a > b ? a : b);
const earlier = (a: Date, b: Date) => (a < b ? a : b);

/**
 * Receivables issued in `range` that count as revenue (RN-17): from the ERP
 * from 2026-10-01 on, from the legacy spreadsheets before it.
 */
function revenueFilter({ from, to }: TimeRange) {
  return {
    OR: [
      {
        source: "ERP",
        issuedAt: { gte: later(from, ERP_HISTORY_START), lt: to },
      },
      {
        source: "SPREADSHEET",
        issuedAt: { gte: from, lt: earlier(to, ERP_HISTORY_START) },
      },
    ],
  } satisfies Prisma.ReceivableWhereInput;
}

export class PrismaDashboardRepository implements DashboardRepository {
  constructor(private readonly database: Database) {}

  readWeeklyRevenue(
    current: TimeRange,
    previous: TimeRange,
  ): Promise<WeeklyRevenueSnapshot> {
    return this.database.$transaction(
      async (tx) => {
        const revenueOf = (range: TimeRange) =>
          tx.receivable.groupBy({
            by: ["customerCode"],
            where: revenueFilter(range),
            _sum: { amountCents: true },
          });
        // One connection serves the whole transaction, so the reads run in turn.
        const currentSums = await revenueOf(current);
        const previousSums = await revenueOf(previous);
        const lastRun = await tx.syncRun.findFirst({
          where: { type: "ERP_SYNC", entity: "receivables", result: "SUCCESS" },
          orderBy: { finishedAt: "desc" },
          select: { finishedAt: true },
        });
        const codes = [
          ...new Set(
            [...currentSums, ...previousSums].map(
              ({ customerCode }) => customerCode,
            ),
          ),
        ];
        const customers = new Map(
          (
            await tx.customer.findMany({
              where: { code: { in: codes } },
              select: { code: true, sellerCode: true, state: true },
            })
          ).map((customer) => [customer.code, customer]),
        );
        const withCustomer = (sums: typeof currentSums): CustomerRevenue[] =>
          sums.map(({ customerCode, _sum }) => {
            const customer = customers.get(customerCode);
            if (!customer) throw new Error("A receivable has no customer.");
            return {
              customerCode,
              sellerCode: customer.sellerCode,
              state: customer.state,
              totalCents: _sum.amountCents ?? 0,
            };
          });
        return {
          current: withCustomer(currentSums),
          previous: withCustomer(previousSums),
          lastSyncAt: lastRun?.finishedAt ?? null,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async listOverdueReceivables(
    sellerCode: string | undefined,
  ): Promise<OverdueReceivable[]> {
    const receivables = await this.database.receivable.findMany({
      where: {
        ...overdueReceivableFilter,
        ...(sellerCode !== undefined && { customer: { sellerCode } }),
      },
      select: {
        amountCents: true,
        dueAt: true,
        customer: {
          select: { code: true, legalName: true, sellerCode: true },
        },
      },
    });
    return receivables.map(({ amountCents, dueAt, customer }) => ({
      customerCode: customer.code,
      legalName: customer.legalName,
      sellerCode: customer.sellerCode,
      amountCents,
      dueAt,
    }));
  }
}
