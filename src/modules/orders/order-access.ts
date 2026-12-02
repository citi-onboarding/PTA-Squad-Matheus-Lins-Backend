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
 * Order access by role (PRD 4.2, RN-08): sellers act on their own orders,
 * managers on any order, finance only reads, admins have no order access.
 */
export function canCreateOrders(role: Role): boolean {
  return role === "SELLER" || role === "MANAGER";
}

export function canReadOrder(
  principal: OrderPrincipal,
  order: OwnedOrder,
): boolean {
  if (principal.role === "MANAGER" || principal.role === "FINANCE") return true;
  return principal.role === "SELLER" && order.sellerUserId === principal.id;
}

export function canEditOrder(
  principal: OrderPrincipal,
  order: OwnedOrder,
): boolean {
  if (principal.role === "MANAGER") return true;
  return principal.role === "SELLER" && order.sellerUserId === principal.id;
}
