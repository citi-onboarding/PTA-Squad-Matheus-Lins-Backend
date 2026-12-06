import { creditReceivableFilter } from "../../shared/customer-credit.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import { customerRefreshRunEntity } from "../../shared/customer-refresh.js";
import type { Database } from "../../shared/database/create-database.js";
import type {
  ChurnBand,
  CustomerStatus,
} from "../../shared/database/generated/enums.js";

export interface CustomerSummary {
  code: string;
  legalName: string;
  cnpj: string;
  city: string;
  state: string;
  sellerCode: string;
  status: CustomerStatus;
  creditLimitCents: number;
}

export interface CustomerDetails extends CustomerSummary {
  segment: string;
  registeredAt: Date;
  /** When the row was last stored from the ERP (sync or refresh). */
  syncedAt: Date;
}

/**
 * When the customer data was confirmed with the ERP, or null (F03): the end of
 * the last clean sync run per entity (successful, nothing rejected) and of the
 * last refresh that stored this customer.
 */
export interface LastSyncTimes {
  customers: Date | null;
  receivables: Date | null;
  refreshedAt: Date | null;
}

/** The latest churn-model result shown on the customer detail (F27, US-004). */
export interface CustomerChurnRisk {
  band: ChurnBand;
  mainReason: string;
  calculatedAt: Date;
}

interface CustomerSnapshot {
  list(sellerCode: string | null): Promise<CustomerSummary[]>;
  findByCode(code: string): Promise<CustomerDetails | null>;
  listUnpaid(
    codes: string[],
  ): Promise<(CreditReceivable & { customerCode: string })[]>;
  findLastSyncTimes(code: string): Promise<LastSyncTimes>;
  findLatestChurnRisk(code: string): Promise<CustomerChurnRisk | null>;
}

export interface CustomerRepository {
  readSnapshot<T>(read: (snapshot: CustomerSnapshot) => Promise<T>): Promise<T>;
}

const customerSummarySelect = {
  code: true,
  legalName: true,
  cnpj: true,
  city: true,
  state: true,
  sellerCode: true,
  status: true,
  creditLimitCents: true,
} as const;

export class PrismaCustomerRepository implements CustomerRepository {
  constructor(private readonly database: Database) {}

  readSnapshot<T>(
    read: (snapshot: CustomerSnapshot) => Promise<T>,
  ): Promise<T> {
    return this.database.$transaction(
      (tx) =>
        read({
          list: (sellerCode) =>
            tx.customer.findMany({
              where: sellerCode === null ? {} : { sellerCode },
              select: customerSummarySelect,
            }),
          findByCode: (code) =>
            tx.customer.findUnique({
              where: { code },
              select: {
                ...customerSummarySelect,
                segment: true,
                registeredAt: true,
                syncedAt: true,
              },
            }),
          listUnpaid: (codes) =>
            tx.receivable.findMany({
              where: {
                customerCode: { in: codes },
                ...creditReceivableFilter,
              },
              select: {
                customerCode: true,
                number: true,
                installment: true,
                amountCents: true,
                dueAt: true,
                status: true,
              },
            }),
          findLastSyncTimes: async (code) => {
            // A run that rejected records did not confirm what it skipped.
            const lastClean = (entity: string) =>
              tx.syncRun
                .findFirst({
                  where: {
                    type: "ERP_SYNC",
                    entity,
                    result: "SUCCESS",
                    itemsRejected: 0,
                  },
                  orderBy: [{ startedAt: "desc" }, { id: "desc" }],
                  select: { finishedAt: true },
                })
                .then((run) => run?.finishedAt ?? null);
            const [customers, receivables, refreshedAt] = await Promise.all([
              lastClean("customers"),
              lastClean("receivables"),
              lastClean(customerRefreshRunEntity(code)),
            ]);
            return { customers, receivables, refreshedAt };
          },
          findLatestChurnRisk: (code) =>
            tx.churnRisk.findFirst({
              where: { customerCode: code },
              orderBy: { calculatedAt: "desc" },
              select: { band: true, mainReason: true, calculatedAt: true },
            }),
        }),
      { isolationLevel: "RepeatableRead" },
    );
  }
}
