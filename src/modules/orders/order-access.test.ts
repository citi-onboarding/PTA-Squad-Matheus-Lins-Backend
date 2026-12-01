import { describe, expect, it } from "vitest";

import { canCreateOrders, canEditOrder, canReadOrder } from "./order-access.js";
import type { OrderPrincipal } from "./order-access.js";

const principal = (
  id: number,
  role: OrderPrincipal["role"],
): OrderPrincipal => ({
  id,
  role,
  sellerCode: role === "SELLER" ? "V01" : null,
});

const ownOrder = { sellerUserId: 1 };
const otherOrder = { sellerUserId: 2 };

describe("F05 / US-005 / RN-08 order access (PRD 4.2)", () => {
  it.each([
    ["SELLER", true],
    ["MANAGER", true],
    ["FINANCE", false],
    ["ADMIN", false],
  ] as const)("lets %s create orders: %s", (role, allowed) => {
    expect(canCreateOrders(role)).toBe(allowed);
  });

  it("lets a seller read and edit only their own orders", () => {
    const seller = principal(1, "SELLER");
    expect(canReadOrder(seller, ownOrder)).toBe(true);
    expect(canEditOrder(seller, ownOrder)).toBe(true);
    expect(canReadOrder(seller, otherOrder)).toBe(false);
    expect(canEditOrder(seller, otherOrder)).toBe(false);
  });

  it("lets a manager read and edit any order", () => {
    const manager = principal(9, "MANAGER");
    expect(canReadOrder(manager, otherOrder)).toBe(true);
    expect(canEditOrder(manager, otherOrder)).toBe(true);
  });

  it("lets finance read any order but not edit it", () => {
    const finance = principal(8, "FINANCE");
    expect(canReadOrder(finance, otherOrder)).toBe(true);
    expect(canEditOrder(finance, otherOrder)).toBe(false);
  });

  it("gives admins no order access", () => {
    const admin = principal(7, "ADMIN");
    expect(canReadOrder(admin, otherOrder)).toBe(false);
    expect(canEditOrder(admin, otherOrder)).toBe(false);
  });
});
