import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { OrderStatus } from "../../shared/database/generated/enums.js";
import { lockOrderRow, unpaidReceivables } from "./orders.repository.js";

/** The locked order a finance step (F08) checks before changing it. */
export interface FinanceOrder {
  id: number;
  status: OrderStatus;
  sellerUserId: number;
}

export interface FinanceTransition {
  status: OrderStatus;
  userId: number;
  at: Date;
  /** The justification or reason, also kept as the history note (RN-12). */
  note: string;
  forwardJustification?: string;
  refusalReason?: string;
  financeDecisionByUserId?: number;
  financeDecisionAt?: Date;
}

/** One order awaiting finance with what the queue shows about it. */
export interface FinanceQueueRow {
  id: number;
  customerCode: string;
  customerName: string;
  sellerName: string;
  totalCents: number;
  creditLimitCents: number;
  unpaidReceivables: CreditReceivable[];
  justification: string | null;
  forwardedAt: Date | null;
}

type FinanceAlertRow = Pick<
  FinanceQueueRow,
  "id" | "customerName" | "sellerName" | "totalCents" | "forwardedAt"
>;

const latestFinanceEntry = {
  where: { to: "AWAITING_FINANCE" },
  orderBy: { id: "desc" },
  take: 1,
  select: { at: true },
} as const;

export interface OrderFinanceRepository {
  /** The callback runs inside a short transaction holding the order row lock. */
  withLocked<T>(
    orderId: number,
    run: (
      order: FinanceOrder,
      transition: (change: FinanceTransition) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T | null>;
  readQueue(): Promise<FinanceQueueRow[]>;
  readAlerts(): Promise<FinanceAlertRow[]>;
}

export class PrismaOrderFinanceRepository implements OrderFinanceRepository {
  constructor(private readonly database: Database) {}

  withLocked<T>(
    orderId: number,
    run: (
      order: FinanceOrder,
      transition: (change: FinanceTransition) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T | null> {
    return this.database.$transaction(async (tx) => {
      if (!(await lockOrderRow(tx, orderId))) return null;
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { id: true, status: true, sellerUserId: true },
      });
      return run(order, async ({ status, userId, at, note, ...fields }) => {
        await tx.order.update({
          where: { id: orderId },
          data: {
            ...fields,
            status,
            updatedAt: at,
            history: {
              create: { from: order.status, to: status, userId, at, note },
            },
          },
          select: { id: true },
        });
      });
    });
  }

  async readAlerts(): Promise<FinanceAlertRow[]> {
    const orders = await this.database.order.findMany({
      where: { status: "AWAITING_FINANCE" },
      orderBy: { id: "asc" },
      select: {
        id: true,
        totalCents: true,
        customer: { select: { legalName: true } },
        seller: { select: { name: true } },
        history: latestFinanceEntry,
      },
    });
    return orders.map((order) => ({
      id: order.id,
      customerName: order.customer.legalName,
      sellerName: order.seller.name,
      totalCents: order.totalCents,
      forwardedAt: order.history[0]?.at ?? null,
    }));
  }

  async readQueue(): Promise<FinanceQueueRow[]> {
    const orders = await this.database.order.findMany({
      where: { status: "AWAITING_FINANCE" },
      orderBy: { id: "asc" },
      select: {
        id: true,
        customerCode: true,
        totalCents: true,
        forwardJustification: true,
        seller: { select: { name: true } },
        customer: {
          select: {
            legalName: true,
            creditLimitCents: true,
            receivables: unpaidReceivables,
          },
        },
        history: latestFinanceEntry,
      },
    });
    return orders.map((order) => ({
      id: order.id,
      customerCode: order.customerCode,
      customerName: order.customer.legalName,
      sellerName: order.seller.name,
      totalCents: order.totalCents,
      creditLimitCents: order.customer.creditLimitCents,
      unpaidReceivables: order.customer.receivables,
      justification: order.forwardJustification,
      forwardedAt: order.history[0]?.at ?? null,
    }));
  }
}
