import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type {
  CustomerRecord,
  ProductRecord,
  ReceivableRecord,
} from "./erp-sync.mappers.js";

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

export class PrismaErpSyncRepository implements ErpSyncRepository {
  constructor(private readonly database: Database) {}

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
    await this.database.$transaction(
      customers.map((customer) =>
        this.database.customer.upsert({
          where: { code: customer.code },
          create: customer,
          update: customer,
        }),
      ),
    );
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

  /** Every OPEN or OVERDUE receivable of the customer, ERP and legacy alike. */
  listUnpaidReceivables(customerCode: string): Promise<CreditReceivable[]> {
    return this.database.receivable.findMany({
      where: { customerCode, status: { in: ["OPEN", "OVERDUE"] } },
      select: {
        number: true,
        installment: true,
        amountCents: true,
        dueAt: true,
        status: true,
      },
    });
  }

  async saveReceivables(receivables: ReceivableRecord[]): Promise<void> {
    await this.database.$transaction(
      receivables.map((receivable) =>
        this.database.receivable.upsert({
          where: { number: receivable.number },
          create: receivable,
          update: receivable,
        }),
      ),
    );
  }
}
