import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import {
  BUSINESS_DAY_MILLISECONDS,
  elapsedBusinessMilliseconds,
} from "./finance-business-time.js";
import type { OrderPrincipal } from "./order-access.js";
import type {
  FinanceOrder,
  FinanceTransition,
  OrderFinanceRepository,
} from "./order-finance.repository.js";
import { OrderRuleError } from "./orders.service.js";

/** One order in the finance queue (F08, US-008). */
export interface FinanceQueueItem {
  id: number;
  customerCode: string;
  customerName: string;
  sellerName: string;
  totalCents: number;
  availableLimitCents: number;
  excessCents: number;
  justification: string;
  forwardedAt: Date;
}

const missing = () =>
  new OrderRuleError("NOT_FOUND", "The order was not found.");

/**
 * F08 (US-008, RN-03, RN-12): forwarding a credit-blocked order to finance,
 * finance's refusal, and the finance queue. Approval sends the order to the
 * ERP and lives in the submission service (design D1).
 */
export class OrderFinanceService {
  constructor(private readonly repository: OrderFinanceRepository) {}

  /** The order's seller or the manager; another seller gets 404 (task #34). */
  async forward(
    principal: OrderPrincipal,
    orderId: number,
    justification: string,
    at: Date,
  ): Promise<void> {
    if (principal.role !== "SELLER" && principal.role !== "MANAGER")
      throw new OrderRuleError(
        "FORBIDDEN",
        "Only the order's seller or the manager forwards it to finance.",
      );
    await this.change(orderId, async (order, transition) => {
      if (principal.role === "SELLER" && order.sellerUserId !== principal.id)
        throw missing();
      if (order.status !== "CREDIT_BLOCKED")
        throw new OrderRuleError(
          "NOT_EDITABLE",
          "Only a credit-blocked order can be forwarded to finance.",
        );
      await transition({
        status: "AWAITING_FINANCE",
        userId: principal.id,
        at,
        note: justification,
        forwardJustification: justification,
      });
    });
  }

  /** Finance only; REJECTED is final (the seller makes another order). */
  async refuse(
    principal: OrderPrincipal,
    orderId: number,
    reason: string,
    at: Date,
  ): Promise<void> {
    if (principal.role !== "FINANCE")
      throw new OrderRuleError("FORBIDDEN", "Only finance refuses an order.");
    await this.change(orderId, async (order, transition) => {
      if (order.status !== "AWAITING_FINANCE")
        throw new OrderRuleError(
          "NOT_EDITABLE",
          "Only an order awaiting finance can be refused.",
        );
      await transition({
        status: "REJECTED",
        userId: principal.id,
        at,
        note: reason,
        refusalReason: reason,
        financeDecisionByUserId: principal.id,
        financeDecisionAt: at,
      });
    });
  }

  /** Orders awaiting finance, oldest forward first, with the shared credit rule. */
  async queue(now: Date): Promise<FinanceQueueItem[]> {
    const rows = await this.repository.readQueue();
    return rows
      .map((row) => {
        const { availableLimitCents } = calculateCustomerCredit(
          row.creditLimitCents,
          row.unpaidReceivables,
          now,
        );
        return {
          id: row.id,
          customerCode: row.customerCode,
          customerName: row.customerName,
          sellerName: row.sellerName,
          totalCents: row.totalCents,
          availableLimitCents,
          excessCents: Math.max(0, row.totalCents - availableLimitCents),
          justification: row.justification ?? "",
          forwardedAt: row.forwardedAt ?? now,
        };
      })
      .sort((a, b) => a.forwardedAt.getTime() - b.forwardedAt.getTime());
  }

  async alerts(now: Date) {
    const rows = await this.repository.readAlerts();
    return rows.flatMap(({ id, forwardedAt, ...order }) => {
      if (!forwardedAt) return [];
      const elapsed = elapsedBusinessMilliseconds(forwardedAt, now);
      if (elapsed <= BUSINESS_DAY_MILLISECONDS) return [];
      return [
        {
          ...order,
          orderId: id,
          forwardedAt,
          businessDaysWaiting: Math.floor(elapsed / BUSINESS_DAY_MILLISECONDS),
        },
      ];
    });
  }

  private async change(
    orderId: number,
    run: (
      order: FinanceOrder,
      transition: (change: FinanceTransition) => Promise<void>,
    ) => Promise<void>,
  ): Promise<void> {
    const found = await this.repository.withLocked(orderId, async (...args) => {
      await run(...args);
      return true;
    });
    if (!found) throw missing();
  }
}
