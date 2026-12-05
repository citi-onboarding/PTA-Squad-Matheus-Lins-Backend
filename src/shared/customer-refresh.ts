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

/**
 * The `SyncRun` entity under which a refresh records that it confirmed one
 * customer and its receivables with the ERP (F03, US-003). Shared so the
 * erp-sync writer and the customers reader agree without importing each other.
 */
export function customerRefreshRunEntity(code: string): string {
  return `customer-refresh:${code}`;
}
