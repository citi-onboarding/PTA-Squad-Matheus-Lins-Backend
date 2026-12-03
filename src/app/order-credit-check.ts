import { createCustomerRefresher } from "../modules/erp-sync/erp-sync.refresh.js";
import { PrismaErpSyncRepository } from "../modules/erp-sync/erp-sync.repository.js";
import { createOrderCreditCheck } from "../modules/orders/order-credit-check.js";
import type { CheckOrderCredit } from "../modules/orders/order-credit-check.js";
import { PrismaOrderCreditRepository } from "../modules/orders/order-credit.repository.js";
import type { Database } from "../shared/database/create-database.js";
import type { ErpClient } from "../shared/erp/erp-client.js";

interface AppOrderCreditCheckDependencies {
  database: Database;
  erp: Pick<ErpClient, "getCustomer" | "listReceivables">;
  now?: () => Date;
}

export function createAppCustomerRefresher({
  database,
  erp,
  now = () => new Date(),
}: AppOrderCreditCheckDependencies) {
  return createCustomerRefresher({
    erp,
    repository: new PrismaErpSyncRepository(database),
    now,
  });
}

/**
 * Wires the order credit check (orders module) to the ERP customer refresh
 * (erp-sync module), so neither module imports the other (F06, US-006). The
 * order submission flow calls the returned `checkOrderCredit(orderId, userId)`.
 */
export function createAppOrderCreditCheck({
  database,
  erp,
  now = () => new Date(),
}: AppOrderCreditCheckDependencies): CheckOrderCredit {
  const refreshCustomer = createAppCustomerRefresher({ database, erp, now });
  return createOrderCreditCheck({
    repository: new PrismaOrderCreditRepository(database),
    refreshCustomer,
    now,
  });
}
