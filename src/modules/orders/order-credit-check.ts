import type {
  CustomerRefreshResult,
  RefreshCustomer,
} from "../../shared/customer-refresh.js";
import type {
  CustomerStatus,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import type { OrderCreditRepository } from "./order-credit.repository.js";

export type CreditCheckReason =
  "CUSTOMER_NOT_ACTIVE" | "CREDIT_LIMIT_EXCEEDED" | "ERP_UNAVAILABLE";

export interface CreditCheckResult {
  allowed: boolean;
  reason: CreditCheckReason | null;
  /** `null` when the ERP could not confirm the customer. */
  availableLimitCents: number | null;
  totalCents: number;
  excessCents: number;
  /** `null` when the ERP could not confirm the customer. */
  customerStatus: CustomerStatus | null;
}

export type CheckOrderCredit = (
  orderId: number,
  userId: number,
) => Promise<CreditCheckResult>;

export class OrderNotFoundError extends Error {
  constructor(readonly orderId: number) {
    super(`Order ${String(orderId)} was not found.`);
    this.name = "OrderNotFoundError";
  }
}

/** Only a DRAFT order is checked; any other status is a caller error. */
export class OrderNotDraftError extends Error {
  constructor(
    readonly orderId: number,
    readonly status: OrderStatus,
  ) {
    super(`Order ${String(orderId)} is ${status}, not DRAFT.`);
    this.name = "OrderNotDraftError";
  }
}

interface OrderCreditCheckDependencies {
  repository: OrderCreditRepository;
  refreshCustomer: RefreshCustomer;
  now: () => Date;
}

/** A block where the ERP could not confirm the customer's limit or status. */
function unconfirmed(
  reason: CreditCheckReason,
  totalCents: number,
): CreditCheckResult {
  return {
    allowed: false,
    reason,
    availableLimitCents: null,
    totalCents,
    excessCents: 0,
    customerStatus: null,
  };
}

/**
 * Decides at submission whether an order may leave, with the customer's status
 * and receivables refreshed from the ERP (F06, US-006, RN-01, RN-02, RN-03).
 * Blocks are returned, never thrown; the caller chooses the HTTP answer.
 */
export function createOrderCreditCheck({
  repository,
  refreshCustomer,
  now,
}: OrderCreditCheckDependencies): CheckOrderCredit {
  return async (orderId, userId) => {
    const order = await repository.findOrder(orderId);
    if (!order) throw new OrderNotFoundError(orderId);
    if (order.status !== "DRAFT")
      throw new OrderNotDraftError(order.id, order.status);

    const refreshed = await refreshCustomer(order.customerCode);
    const result = evaluateOrderCredit(refreshed, order.totalCents);
    if (result.reason === "CREDIT_LIMIT_EXCEEDED")
      await repository.markCreditBlocked(order.id, userId, now());
    return result;
  };
}

/** Reuses F06's decision when the caller owns the status transition. */
export function evaluateOrderCredit(
  refreshed: CustomerRefreshResult,
  totalCents: number,
): CreditCheckResult {
  if (refreshed.status === "unavailable")
    return unconfirmed("ERP_UNAVAILABLE", totalCents);
  if (refreshed.status === "not-found")
    return unconfirmed("CUSTOMER_NOT_ACTIVE", totalCents);

  const { customerStatus, availableLimitCents } = refreshed;
  const excessCents = Math.max(0, totalCents - availableLimitCents);
  const result = {
    availableLimitCents,
    totalCents,
    excessCents,
    customerStatus,
  };

  if (customerStatus !== "ACTIVE")
    return { allowed: false, reason: "CUSTOMER_NOT_ACTIVE", ...result };
  if (excessCents > 0)
    return { allowed: false, reason: "CREDIT_LIMIT_EXCEEDED", ...result };

  return { allowed: true, reason: null, ...result };
}
