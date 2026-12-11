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
  /** Who created the order; only for the manager and finance (task #36). */
  sellerUserId?: number | undefined;
}

/**
 * Order tracking (F09, US-009): the user's visible orders and an order's
 * status history, under the read rule of RN-08.
 */
export class OrderTrackingService {
  constructor(private readonly repository: OrderTrackingRepository) {}

  /**
   * The manager and finance list every order and may filter by seller (task
   * #36, US-010, PRD §4.2); a seller lists what they created plus their
   * portfolio's orders, and a seller filter is ignored. The routes admit
   * sellers, the manager, and finance.
   */
  listOrders(
    principal: OrderPrincipal,
    filters: OrderListFilters,
  ): Promise<OrderSummary[]> {
    if (principal.role === "MANAGER" || principal.role === "FINANCE")
      return this.repository.listOrders({ all: true, ...filters });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped for a seller.
    const { sellerUserId, ...own } = filters;
    // A seller without a seller code has no portfolio: only what they created.
    const portfolio =
      principal.role === "SELLER"
        ? (customerPortfolio(principal) ?? null)
        : null;
    return this.repository.listOrders({
      createdBy: principal.id,
      portfolio,
      ...own,
    });
  }

  /** The users who created orders, for the seller filter (task #36). */
  listSellers(): Promise<{ id: number; name: string }[]> {
    return this.repository.listSellers();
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
