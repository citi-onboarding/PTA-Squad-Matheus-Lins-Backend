import { customerPortfolio } from "../../shared/customer-portfolio.js";
import { canReadOrder } from "./order-access.js";
import type { OrderPrincipal } from "./order-access.js";
import type {
  OrderHistoryEntry,
  OrderSummary,
  OrderTrackingRepository,
} from "./order-tracking.repository.js";
import type { TrackedOrderStatus } from "./order-tracking.rules.js";
import { OrderRuleError } from "./orders.service.js";

export interface OrderListFilters {
  q?: string | undefined;
  status?: TrackedOrderStatus | undefined;
  customerCode?: string | undefined;
}

/**
 * Order tracking (F09, US-009): the user's visible orders and an order's
 * status history, under the read rule of RN-08.
 */
export class OrderTrackingService {
  constructor(private readonly repository: OrderTrackingRepository) {}

  /**
   * A seller lists what they created plus their portfolio's orders; a manager
   * lists what she created (US-010 is out of scope). The routes admit only
   * sellers and managers.
   */
  listOrders(
    principal: OrderPrincipal,
    filters: OrderListFilters,
  ): Promise<OrderSummary[]> {
    // A seller without a seller code has no portfolio: only what they created.
    const portfolio =
      principal.role === "SELLER"
        ? (customerPortfolio(principal) ?? null)
        : null;
    return this.repository.listOrders({
      createdBy: principal.id,
      portfolio,
      ...filters,
    });
  }

  async readHistory(
    principal: OrderPrincipal,
    orderId: number,
  ): Promise<OrderHistoryEntry[]> {
    const ownership = await this.repository.findOwnership(orderId);
    if (!ownership)
      throw new OrderRuleError("NOT_FOUND", "The order was not found.");
    if (!canReadOrder(principal, ownership, ownership.customerSellerCode))
      throw new OrderRuleError("FORBIDDEN", "Order access is denied.");
    return this.repository.readHistory(orderId);
  }
}
