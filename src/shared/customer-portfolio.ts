import type { Role } from "./database/generated/enums.js";

export interface CustomerPrincipal {
  id: number;
  role: Role;
  sellerCode: string | null;
}

// A string scopes the portfolio, null grants global access, and undefined denies access.
export function customerPortfolio({
  role,
  sellerCode,
}: CustomerPrincipal): string | null | undefined {
  if (role === "MANAGER" || role === "FINANCE") return null;
  if (role === "SELLER" && sellerCode?.trim()) return sellerCode;
  return undefined;
}

export function canAccessCustomer(
  principal: CustomerPrincipal,
  customerSellerCode: string,
): boolean {
  const portfolio = customerPortfolio(principal);
  return portfolio === null || portfolio === customerSellerCode;
}
