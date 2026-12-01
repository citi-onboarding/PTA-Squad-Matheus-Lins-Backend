import type { CustomerStatus } from "./database/generated/enums.js";

/**
 * Outcome of re-reading one customer and its receivables from the ERP
 * (F06, US-006). Shared so the orders module depends on this contract, not on
 * the erp-sync module that implements it.
 */
export type CustomerRefreshResult =
  | {
      status: "refreshed";
      customerStatus: CustomerStatus;
      availableLimitCents: number;
    }
  | { status: "not-found" }
  | { status: "unavailable" };

export type RefreshCustomer = (code: string) => Promise<CustomerRefreshResult>;
