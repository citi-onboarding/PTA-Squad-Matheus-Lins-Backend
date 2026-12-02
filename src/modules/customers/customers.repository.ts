import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { CustomerStatus } from "../../shared/database/generated/enums.js";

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

/** End of the last successful ERP sync run per entity, or null (F03). */
export interface LastSyncTimes {
  customers: Date | null;
  receivables: Date | null;
}

interface CustomerSnapshot {
  list(sellerCode: string | null): Promise<CustomerSummary[]>;
  findByCode(code: string): Promise<CustomerDetails | null>;
  listUnpaid(
    codes: string[],
  ): Promise<(CreditReceivable & { customerCode: string })[]>;
  findLastSyncTimes(): Promise<LastSyncTimes>;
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
                status: { in: ["OPEN", "OVERDUE"] },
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
          findLastSyncTimes: async () => {
            // Same runs as the header's sync status (ERP_SYNC, SUCCESS).
            const lastSuccess = (entity: "customers" | "receivables") =>
              tx.syncRun
                .findFirst({
                  where: { type: "ERP_SYNC", entity, result: "SUCCESS" },
                  orderBy: [{ startedAt: "desc" }, { id: "desc" }],
                  select: { finishedAt: true },
                })
                .then((run) => run?.finishedAt ?? null);
            const [customers, receivables] = await Promise.all([
              lastSuccess("customers"),
              lastSuccess("receivables"),
            ]);
            return { customers, receivables };
          },
        }),
      { isolationLevel: "RepeatableRead" },
    );
  }
}
