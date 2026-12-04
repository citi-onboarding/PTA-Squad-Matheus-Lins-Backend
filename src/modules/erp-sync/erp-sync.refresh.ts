import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import type { RefreshCustomer } from "../../shared/customer-refresh.js";
import type { ErpClient } from "../../shared/erp/erp-client.js";
import {
  ErpRequestError,
  RateLimitedError,
} from "../../shared/erp/erp-errors.js";
import type {
  ErpCustomer,
  ErpReceivable,
} from "../../shared/erp/erp-schemas.js";
import { toCustomer, toReceivable } from "./erp-sync.mappers.js";
import type { CustomerRecord, ReceivableRecord } from "./erp-sync.mappers.js";
import type { StoredCustomerCredit } from "./erp-sync.repository.js";

/** Persistence the single-customer refresh needs (F06). */
export interface CustomerRefreshRepository {
  /**
   * Stores the customer and its receivables, never over newer stored ERP
   * data, and reads back the stored state in the same transaction. When the
   * customer is stored, it also records that both were confirmed with the ERP
   * at `confirmedAt` (F03).
   */
  saveCustomerWithReceivables(
    customer: CustomerRecord,
    receivables: ReceivableRecord[],
    confirmedAt: Date,
  ): Promise<StoredCustomerCredit>;
}

interface CustomerRefresherDependencies {
  erp: Pick<ErpClient, "getCustomer" | "listReceivables">;
  repository: CustomerRefreshRepository;
  now: () => Date;
}

type ErpCustomerRead =
  | { status: "read"; customer: ErpCustomer; receivables: ErpReceivable[] }
  | { status: "not-found" }
  | { status: "unavailable" };

/**
 * Reads the customer and its receivables from the ERP. ERP failures after the
 * client's retries, waits longer than the client allows, and invalid records
 * mean "unavailable": a missing debt would overstate the limit. Other errors
 * are rethrown.
 */
async function readFromErp(
  erp: CustomerRefresherDependencies["erp"],
  code: string,
): Promise<ErpCustomerRead> {
  try {
    const lookup = await erp.getCustomer(code);
    if (lookup.status === "not-found") return { status: "not-found" };
    if (lookup.status === "invalid") return { status: "unavailable" };

    const receivables = await erp.listReceivables({ customer: code });
    if (receivables.rejected.length > 0) return { status: "unavailable" };
    // Another customer's receivable means the ERP did not apply the filter.
    if (receivables.items.some(({ cliente }) => cliente !== code))
      return { status: "unavailable" };

    return {
      status: "read",
      customer: lookup.customer,
      receivables: receivables.items,
    };
  } catch (error) {
    // RateLimitedError (e.g. the daily limit) is not an ErpRequestError.
    if (error instanceof ErpRequestError || error instanceof RateLimitedError)
      return { status: "unavailable" };
    throw error;
  }
}

/**
 * Builds `refreshCustomerFromErp(code)`, which re-reads one customer and its
 * receivables from the ERP, stores them with the sync mappers (never over newer
 * stored ERP data), and recalculates the available limit over every unpaid
 * receivable, legacy ones included (F06, US-006, RN-01). Nothing is decided on
 * old or incomplete data.
 */
export function createCustomerRefresher({
  erp,
  repository,
  now,
}: CustomerRefresherDependencies): RefreshCustomer {
  return async function refreshCustomerFromErp(code) {
    const read = await readFromErp(erp, code);
    if (read.status !== "read") return read;

    const stored = await repository.saveCustomerWithReceivables(
      toCustomer(read.customer),
      read.receivables.map(toReceivable),
      now(),
    );

    const { availableLimitCents } = calculateCustomerCredit(
      stored.creditLimitCents,
      stored.unpaidReceivables,
      now(),
    );
    return {
      status: "refreshed",
      customerStatus: stored.status,
      availableLimitCents,
    };
  };
}
