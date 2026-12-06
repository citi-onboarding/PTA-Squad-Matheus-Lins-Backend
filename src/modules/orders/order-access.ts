import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type { Role } from "../../shared/database/generated/enums.js";

export interface OrderPrincipal {
  id: number;
  role: Role;
  sellerCode: string | null;
}

export interface OwnedOrder {
  sellerUserId: number;
}

/**
 * Order access by role (PRD 4.2, RN-08): sellers act on their own orders and
 * read their portfolio's orders too (F09), managers act on any order, finance
 * only reads, admins have no order access.
 */
export function canCreateOrders(role: Role): boolean {
  return role === "SELLER" || role === "MANAGER";
}

export function canReadOrder(
  principal: OrderPrincipal,
  order: OwnedOrder,
  customerSellerCode: string,
): boolean {
  if (principal.role === "MANAGER" || principal.role === "FINANCE") return true;
  if (principal.role !== "SELLER") return false;
  return (
    order.sellerUserId === principal.id ||
    canAccessCustomer(principal, customerSellerCode)
  );
}

/**
 * Whether the role, creator, and portfolio let the user edit or submit the
 * order (F09 `canEdit`): the same owner and portfolio checks that item edits
 * (F05) and submission (F07) enforce. The status rules are checked apart.
 */
export function canActOnOrder(
  principal: OrderPrincipal,
  order: OwnedOrder,
  customerSellerCode: string,
): boolean {
  return (
    canEditOrder(principal, order) &&
    canAccessCustomer(principal, customerSellerCode)
  );
}

export function canEditOrder(
  principal: OrderPrincipal,
  order: OwnedOrder,
): boolean {
  if (principal.role === "MANAGER") return true;
  return principal.role === "SELLER" && order.sellerUserId === principal.id;
}
