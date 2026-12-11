import { overdueReceivableFilter } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import { ERP_HISTORY_START } from "../../shared/erp-history-start.js";
import type { AllocationItem } from "./dashboard.allocation.js";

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

/** Issue instant and amount of one receivable that counts as revenue. */
export interface IssuedReceivable {
  issuedAt: Date;
  amountCents: number;
}

export interface MonthlyRevenueSnapshot {
  receivables: IssuedReceivable[];
  /** End of the last successful ERP receivables synchronization. */
  lastSyncAt: Date | null;
}

/** One receivable of a month with its customer's current seller and its origin order items. */
export interface AllocatableReceivable {
  amountCents: number;
  sellerCode: string;
  items: AllocationItem[];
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
  /** Receivables issued in `range` that count as revenue (RN-17) and the last sync. */
  readMonthlyRevenue(range: TimeRange): Promise<MonthlyRevenueSnapshot>;
  /** Receivables issued in `range` with their seller and origin order items (F15). */
  readMonthReceivables(range: TimeRange): Promise<AllocatableReceivable[]>;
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

type Client = Prisma.TransactionClient;

/** End of the last successful ERP receivables synchronization, or null. */
async function lastReceivablesSync(tx: Client): Promise<Date | null> {
  const lastRun = await tx.syncRun.findFirst({
    where: { type: "ERP_SYNC", entity: "receivables", result: "SUCCESS" },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true },
  });
  return lastRun?.finishedAt ?? null;
}

/** Order number and customer: order numbers alone repeat across customers. */
const orderKey = (orderNumber: number, customerCode: string) =>
  `${String(orderNumber)}|${customerCode}`;

/** Items of the legacy orders, by order key, without cancelled lines. */
async function invoicedLegacyItems(
  tx: Client,
  orderNumbers: Set<number>,
  customerCodes: Set<string>,
): Promise<Map<string, AllocationItem[]>> {
  const items = new Map<string, AllocationItem[]>();
  if (orderNumbers.size === 0) return items;
  const lines = await tx.legacyOrderLine.findMany({
    where: {
      status: "INVOICED",
      orderNumber: { in: [...orderNumbers] },
      customerCode: { in: [...customerCodes] },
    },
    select: {
      orderNumber: true,
      customerCode: true,
      productCode: true,
      totalCents: true,
      product: { select: { category: true } },
    },
  });
  for (const line of lines) {
    const key = orderKey(line.orderNumber, line.customerCode);
    const orderItems = items.get(key) ?? [];
    orderItems.push({
      productCode: line.productCode,
      category: line.product.category,
      valueCents: line.totalCents,
    });
    items.set(key, orderItems);
  }
  return items;
}

/** Items of the portal orders with these ERP order numbers, by order key. */
async function portalOrderItems(
  tx: Client,
  erpOrderNumbers: Set<number>,
): Promise<Map<string, AllocationItem[]>> {
  const items = new Map<string, AllocationItem[]>();
  if (erpOrderNumbers.size === 0) return items;
  const orders = await tx.order.findMany({
    where: { erpOrderNumber: { in: [...erpOrderNumbers] } },
    select: {
      erpOrderNumber: true,
      customerCode: true,
      items: {
        select: {
          productCode: true,
          subtotalCents: true,
          product: { select: { category: true } },
        },
      },
    },
  });
  for (const order of orders) {
    if (order.erpOrderNumber === null) continue;
    items.set(
      orderKey(order.erpOrderNumber, order.customerCode),
      order.items.map((item) => ({
        productCode: item.productCode,
        category: item.product.category,
        valueCents: item.subtotalCents,
      })),
    );
  }
  return items;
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
        const lastSyncAt = await lastReceivablesSync(tx);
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
          lastSyncAt,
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

  readMonthlyRevenue(range: TimeRange): Promise<MonthlyRevenueSnapshot> {
    return this.database.$transaction(
      async (tx) => {
        const receivables = await tx.receivable.findMany({
          where: revenueFilter(range),
          select: { issuedAt: true, amountCents: true },
        });
        const lastSyncAt = await lastReceivablesSync(tx);
        return { receivables, lastSyncAt };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  /**
   * Receivables of `range` with their origin order items (F15): a spreadsheet
   * receivable uses the invoiced legacy lines of its order number and
   * customer; an ERP receivable uses the items of the portal order of its ERP
   * order number and customer. The sources are never crossed.
   */
  readMonthReceivables(range: TimeRange): Promise<AllocatableReceivable[]> {
    return this.database.$transaction(
      async (tx) => {
        const receivables = await tx.receivable.findMany({
          where: revenueFilter(range),
          select: {
            amountCents: true,
            source: true,
            customerCode: true,
            legacyOrderNumber: true,
            erpOrderNumber: true,
            customer: { select: { sellerCode: true } },
          },
        });
        const legacyNumbers = new Set<number>();
        const erpNumbers = new Set<number>();
        const customers = new Set<string>();
        for (const row of receivables) {
          customers.add(row.customerCode);
          if (row.source === "SPREADSHEET" && row.legacyOrderNumber !== null)
            legacyNumbers.add(row.legacyOrderNumber);
          if (row.source === "ERP" && row.erpOrderNumber !== null)
            erpNumbers.add(row.erpOrderNumber);
        }

        const legacyItems = await invoicedLegacyItems(
          tx,
          legacyNumbers,
          customers,
        );
        const portalItems = await portalOrderItems(tx, erpNumbers);

        return receivables.map((row) => {
          // A receivable looks only at the orders of its own source.
          const orderNumber =
            row.source === "SPREADSHEET"
              ? row.legacyOrderNumber
              : row.erpOrderNumber;
          const itemsByOrder =
            row.source === "SPREADSHEET" ? legacyItems : portalItems;
          return {
            amountCents: row.amountCents,
            sellerCode: row.customer.sellerCode,
            items:
              orderNumber === null
                ? []
                : (itemsByOrder.get(orderKey(orderNumber, row.customerCode)) ??
                  []),
          };
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
}
