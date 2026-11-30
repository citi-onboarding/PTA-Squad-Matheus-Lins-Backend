import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { Role } from "./database/generated/enums.js";

interface Principal {
  id: number;
  role: Role;
  sellerCode: string | null;
}

// Keep the Red assertions executable while the production policy is absent.
const modulePath = "./customer-portfolio.js";
const portfolioModule: {
  canAccessCustomer?: (
    principal: Principal,
    customerSellerCode: string,
  ) => boolean;
} = existsSync(new URL("./customer-portfolio.ts", import.meta.url))
  ? ((await import(modulePath)) as typeof portfolioModule)
  : {};

describe("F04 / US-004 / RN-08 canAccessCustomer", () => {
  it.each([
    ["SELLER", "V01", "V01", true],
    ["SELLER", "V01", "V02", false],
    ["SELLER", "V01", "v01", false],
    ["SELLER", null, "V01", false],
    ["SELLER", " ", " ", false],
    ["MANAGER", null, "V02", true],
    ["FINANCE", null, "V02", true],
    ["ADMIN", "V01", "V01", false],
  ] as const)(
    "checks %s with seller code %s against %s",
    (role, sellerCode, customerCode, allowed) => {
      expect(
        portfolioModule.canAccessCustomer?.(
          { id: 1, role, sellerCode },
          customerCode,
        ),
      ).toBe(allowed);
    },
  );
});
