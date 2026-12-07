import { creditReceivableFilter } from "../../shared/customer-credit.js";
import { customerRefreshRunEntity } from "../../shared/customer-refresh.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type { CustomerStatus } from "../../shared/database/generated/enums.js";
import type {
  CustomerRecord,
  ProductRecord,
  ReceivableRecord,
} from "./erp-sync.mappers.js";

/** The stored state of a customer after a refresh, as the credit rule needs it. */
export interface StoredCustomerCredit {
  status: CustomerStatus;
  creditLimitCents: number;
  /** Every OPEN or OVERDUE ERP receivable of the customer; spreadsheet ones never count. */
  unpaidReceivables: CreditReceivable[];
}

type Client = Prisma.TransactionClient;

/**
 * Inserts missing customers and updates stored ones only when the stored ERP
 * update time is not later than the incoming one, so older ERP data never
 * replaces newer data (F06, US-006).
 */
function customerWrites(client: Client, customers: CustomerRecord[]) {
  return [
    client.customer.createMany({ data: customers, skipDuplicates: true }),
    ...customers.map((customer) =>
      client.customer.updateMany({
        where: {
          code: customer.code,
          erpUpdatedAt: { lte: customer.erpUpdatedAt },
        },
        data: customer,
      }),
    ),
  ];
}

/**
 * Same rule as {@link customerWrites}; a receivable without an ERP update time
 * came from a spreadsheet and is always overwritten by the ERP (RN-09).
 */
function receivableWrites(client: Client, receivables: ReceivableRecord[]) {
  return [
    client.receivable.createMany({ data: receivables, skipDuplicates: true }),
    ...receivables.map((receivable) =>
      client.receivable.updateMany({
        where: {
          number: receivable.number,
          OR: [
            { erpUpdatedAt: null },
            { erpUpdatedAt: { lte: receivable.erpUpdatedAt } },
          ],
        },
        data: receivable,
      }),
    ),
  ];
}

export type SyncEntity = "customers" | "products" | "receivables";

export type RunResult = "SUCCESS" | "FAILURE";

export interface RunOutcome {
  result: RunResult;
  finishedAt: Date;
  itemsRead: number;
  itemsRejected: number;
  cursorAt: Date | null;
  error: string | null;
}

export interface LastSuccessfulRun {
  cursorAt: Date | null;
  finishedAt: Date | null;
}

/** The newest run of an entity, whatever its result. */
export interface LastAttempt {
  startedAt: Date;
  result: "RUNNING" | RunResult;
}

/** A run that has not ended yet. */
export interface RunningRun {
  entity: string;
  startedAt: Date;
}

export interface ErpSyncRepository {
  startRun(entity: SyncEntity, startedAt: Date): Promise<number>;
  finishRun(runId: number, outcome: RunOutcome): Promise<void>;
  findLastSuccessfulRun(entity: SyncEntity): Promise<LastSuccessfulRun | null>;
  findLastAttemptByEntity(entity: SyncEntity): Promise<LastAttempt | null>;
  findRunningRun(): Promise<RunningRun | null>;
  /** Ends every run still RUNNING that started at or before `startedBefore` as `stale run`. */
  markStaleRuns(startedBefore: Date, now: Date): Promise<number>;
  findMissingCustomerCodes(codes: string[]): Promise<string[]>;
  saveCustomers(customers: CustomerRecord[]): Promise<void>;
  saveProducts(products: ProductRecord[]): Promise<void>;
  saveReceivables(receivables: ReceivableRecord[]): Promise<void>;
}

const syncHistoryFields = {
  type: true,
  entity: true,
  startedAt: true,
  finishedAt: true,
  result: true,
  itemsRead: true,
  itemsRejected: true,
  error: true,
} as const;

export type SyncHistoryRun = Prisma.SyncRunGetPayload<{
  select: typeof syncHistoryFields;
}>;

export interface SyncHistoryRepository {
  listSyncHistory(
    page: number,
    pageSize: number,
  ): Promise<{
    runs: SyncHistoryRun[];
    totalItems: number;
  }>;
}

export class PrismaErpSyncRepository
  implements ErpSyncRepository, SyncHistoryRepository
{
  constructor(private readonly database: Database) {}

  listSyncHistory(page: number, pageSize: number) {
    return this.database.$transaction(
      async (tx) => {
        const where = { type: "ERP_SYNC" } as const;
        const totalItems = await tx.syncRun.count({ where });
        if (page > Math.ceil(totalItems / pageSize))
          return { runs: [], totalItems };

        const runs = await tx.syncRun.findMany({
          where,
          orderBy: [{ startedAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: syncHistoryFields,
        });
        return { runs, totalItems };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async startRun(entity: SyncEntity, startedAt: Date): Promise<number> {
    const run = await this.database.syncRun.create({
      data: { type: "ERP_SYNC", entity, startedAt },
    });
    return run.id;
  }

  async finishRun(runId: number, outcome: RunOutcome): Promise<void> {
    await this.database.syncRun.update({ where: { id: runId }, data: outcome });
  }

  findLastSuccessfulRun(entity: SyncEntity): Promise<LastSuccessfulRun | null> {
    return this.database.syncRun.findFirst({
      where: { type: "ERP_SYNC", entity, result: "SUCCESS" },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { cursorAt: true, finishedAt: true },
    });
  }

  findLastAttemptByEntity(entity: SyncEntity): Promise<LastAttempt | null> {
    return this.database.syncRun.findFirst({
      where: { type: "ERP_SYNC", entity },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { startedAt: true, result: true },
    });
  }

  findRunningRun(): Promise<RunningRun | null> {
    return this.database.syncRun.findFirst({
      where: { type: "ERP_SYNC", result: "RUNNING" },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { entity: true, startedAt: true },
    });
  }

  async markStaleRuns(startedBefore: Date, now: Date): Promise<number> {
    const { count } = await this.database.syncRun.updateMany({
      where: {
        type: "ERP_SYNC",
        result: "RUNNING",
        startedAt: { lte: startedBefore },
      },
      data: { result: "FAILURE", error: "stale run", finishedAt: now },
    });
    return count;
  }

  async findMissingCustomerCodes(codes: string[]): Promise<string[]> {
    const stored = await this.database.customer.findMany({
      where: { code: { in: codes } },
      select: { code: true },
    });
    const storedCodes = new Set(stored.map(({ code }) => code));
    return codes.filter((code) => !storedCodes.has(code));
  }

  async saveCustomers(customers: CustomerRecord[]): Promise<void> {
    await this.database.$transaction(customerWrites(this.database, customers));
  }

  async saveProducts(products: ProductRecord[]): Promise<void> {
    await this.database.$transaction(
      products.map((product) =>
        this.database.product.upsert({
          where: { code: product.code },
          create: product,
          update: product,
        }),
      ),
    );
  }

  /**
   * Stores one customer and its receivables and reads back, in the same
   * transaction, the stored customer and its unpaid receivables (F06, US-006).
   */
  saveCustomerWithReceivables(
    customer: CustomerRecord,
    receivables: ReceivableRecord[],
    confirmedAt: Date,
  ): Promise<StoredCustomerCredit> {
    return this.database.$transaction(async (tx) => {
      let customerStored = false;
      for (const write of customerWrites(tx, [customer]))
        if ((await write).count > 0) customerStored = true;
      for (const write of receivableWrites(tx, receivables)) await write;
      // An older ERP customer version is not stored, so nothing is confirmed.
      if (customerStored)
        await tx.syncRun.create({
          data: {
            type: "ERP_SYNC",
            entity: customerRefreshRunEntity(customer.code),
            result: "SUCCESS",
            startedAt: confirmedAt,
            finishedAt: confirmedAt,
            itemsRead: 1 + receivables.length,
            itemsRejected: 0,
          },
        });
      const stored = await tx.customer.findUniqueOrThrow({
        where: { code: customer.code },
        select: { status: true, creditLimitCents: true },
      });
      const unpaidReceivables = await tx.receivable.findMany({
        where: {
          customerCode: customer.code,
          ...creditReceivableFilter,
        },
        select: {
          number: true,
          installment: true,
          amountCents: true,
          dueAt: true,
          status: true,
        },
      });
      return { ...stored, unpaidReceivables };
    });
  }

  async saveReceivables(receivables: ReceivableRecord[]): Promise<void> {
    await this.database.$transaction(
      receivableWrites(this.database, receivables),
    );
  }
}
