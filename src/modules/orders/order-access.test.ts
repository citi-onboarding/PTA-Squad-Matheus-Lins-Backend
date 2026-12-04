import { describe, expect, it } from "vitest";

import {
  canActOnOrder,
  canCreateOrders,
  canEditOrder,
  canReadOrder,
} from "./order-access.js";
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
/** The seller's own portfolio, and a portfolio that is not theirs. */
const OWN = "V01";
const FOREIGN = "V02";

describe("F05 / US-005 / RN-08 order access (PRD 4.2)", () => {
  it.each([
    ["SELLER", true],
    ["MANAGER", true],
    ["FINANCE", false],
    ["ADMIN", false],
  ] as const)("lets %s create orders: %s", (role, allowed) => {
    expect(canCreateOrders(role)).toBe(allowed);
  });

  it("lets a seller read and edit their own orders, but not another seller's order outside their portfolio", () => {
    const seller = principal(1, "SELLER");
    expect(canReadOrder(seller, ownOrder, OWN)).toBe(true);
    expect(canEditOrder(seller, ownOrder)).toBe(true);
    expect(canReadOrder(seller, otherOrder, FOREIGN)).toBe(false);
    expect(canEditOrder(seller, otherOrder)).toBe(false);
  });

  it("lets a manager read and edit any order", () => {
    const manager = principal(9, "MANAGER");
    expect(canReadOrder(manager, otherOrder, FOREIGN)).toBe(true);
    expect(canEditOrder(manager, otherOrder)).toBe(true);
  });

  it("lets finance read any order but not edit it", () => {
    const finance = principal(8, "FINANCE");
    expect(canReadOrder(finance, otherOrder, FOREIGN)).toBe(true);
    expect(canEditOrder(finance, otherOrder)).toBe(false);
  });

  it("gives admins no order access", () => {
    const admin = principal(7, "ADMIN");
    expect(canReadOrder(admin, otherOrder, OWN)).toBe(false);
    expect(canEditOrder(admin, otherOrder)).toBe(false);
  });
});

describe("F09 / US-009 / RN-08 order reads by portfolio", () => {
  const seller = principal(1, "SELLER");

  it("lets a seller read an order of their portfolio created by someone else", () => {
    expect(canReadOrder(seller, { sellerUserId: 3 }, OWN)).toBe(true);
  });

  it("lets a seller keep reading their own order whose customer left their portfolio", () => {
    expect(canReadOrder(seller, ownOrder, FOREIGN)).toBe(true);
  });

  it("refuses a seller an order they did not create outside their portfolio", () => {
    expect(canReadOrder(seller, otherOrder, FOREIGN)).toBe(false);
  });

  it("gives a seller without a seller code only the orders they created", () => {
    const noCode: OrderPrincipal = { id: 6, role: "SELLER", sellerCode: null };
    expect(canReadOrder(noCode, { sellerUserId: 6 }, OWN)).toBe(true);
    expect(canReadOrder(noCode, otherOrder, OWN)).toBe(false);
  });
});

describe("F09 / US-009 / RN-08 canEdit: who may edit or submit now", () => {
  it.each([
    [
      "the seller who created it, customer in their portfolio",
      principal(1, "SELLER"),
      ownOrder,
      OWN,
      true,
    ],
    [
      "the seller who created it, customer moved away",
      principal(1, "SELLER"),
      ownOrder,
      FOREIGN,
      false,
    ],
    [
      "a seller reading a portfolio order created by the manager",
      principal(1, "SELLER"),
      { sellerUserId: 3 },
      OWN,
      false,
    ],
    [
      "a manager, on any order",
      principal(3, "MANAGER"),
      otherOrder,
      FOREIGN,
      true,
    ],
    ["finance", principal(4, "FINANCE"), otherOrder, OWN, false],
    ["an admin", principal(5, "ADMIN"), otherOrder, OWN, false],
  ] as const)("is %s → %s", (_case, who, order, portfolio, allowed) => {
    expect(canActOnOrder(who, order, portfolio)).toBe(allowed);
  });
});
