import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type { HistoryLoadFile } from "../../shared/database/generated/enums.js";
import type { CustomerRegisterPlan } from "./history-load.customers.js";
import { legacyLineKey as lineKey } from "./history-load.orders.js";
import type {
  ErpOrderCustomerRef,
  ErpProductRef,
  LegacyOrderLine,
  OrdersPlan,
} from "./history-load.orders.js";
import type {
  LegacyReceivable,
  ReceivablesPlan,
} from "./history-load.receivables.js";
import type { LoadCounts, LoadIssue } from "./history-load.types.js";

/** `SyncRun.entity` of each history-load file. */
export type HistoryLoadEntity =
  "legacy-customers" | "legacy-receivables" | "legacy-orders";

/** ERP sync entities the load depends on. */
export type ErpSyncEntity = "customers" | "products" | "receivables";

export interface RunTimes {
  startedAt: Date;
  finishedAt: Date;
}

/** A receivable from the ERP appeared for a planned number while the file was written. */
export class ErpChangedError extends Error {
  constructor() {
    super("ERP data changed during the load; run it again");
    this.name = "ErpChangedError";
  }
}

export interface HistoryLoadRepository {
  /** Whether an ERP sync of the entity has ever succeeded. */
  hasSuccessfulErpSync(entity: ErpSyncEntity): Promise<boolean>;
  /** Whether an ERP sync run is still RUNNING (the lock of ADR 0006). */
  hasRunningErpSync(): Promise<boolean>;
  /** ERP customers with the seller the ERP assigns to each. */
  listErpCustomers(): Promise<ErpOrderCustomerRef[]>;
  /** Every ERP product, inactive ones included (RN-04 applies to new orders only). */
  listErpProducts(): Promise<ErpProductRef[]>;
  /** Numbers of the receivables stored with `source = ERP`. */
  listErpReceivableNumbers(): Promise<ReadonlySet<number>>;
  /** Mappings, the file's issues, and a SUCCESS run, in one transaction. */
  saveCustomerRegister(
    plan: CustomerRegisterPlan,
    run: RunTimes,
  ): Promise<void>;
  /** Spreadsheet receivables, the file's issues, and a SUCCESS run, in one transaction. */
  saveReceivables(plan: ReceivablesPlan, run: RunTimes): Promise<void>;
  /** Legacy order lines, the file's issues, and a SUCCESS run, in one transaction. */
  saveOrderLines(plan: OrdersPlan, run: RunTimes): Promise<void>;
  /** A FAILURE run of the file; nothing else is written. */
  recordFailure(
    entity: HistoryLoadEntity,
    error: string,
    run: RunTimes,
  ): Promise<void>;
}

type Client = Prisma.TransactionClient;

/** Thousands of rows exceed Prisma's 5-second default (design D2). */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };
const BATCH_SIZE = 1_000;

function batches<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    result.push(items.slice(start, start + BATCH_SIZE));
  }
  return result;
}

function successfulRun(
  entity: HistoryLoadEntity,
  counts: LoadCounts,
  { startedAt, finishedAt }: RunTimes,
): Prisma.SyncRunCreateInput {
  return {
    type: "HISTORY_LOAD",
    entity,
    startedAt,
    finishedAt,
    result: "SUCCESS",
    itemsRead: counts.read,
    itemsRejected: counts.discarded + counts.pending,
    itemsLoaded: counts.loaded,
    itemsDiscarded: counts.discarded,
    itemsPending: counts.pending,
  };
}

/**
 * Makes the file's issues match the plan: removes the ones no longer planned,
 * adds the new ones, and updates the changed ones, so unchanged issues keep
 * their ids (design D4).
 */
async function replaceIssues(
  client: Client,
  file: HistoryLoadFile,
  issues: readonly LoadIssue[],
): Promise<void> {
  const key = ({ rowNumber, reason }: { rowNumber: number; reason: string }) =>
    `${String(rowNumber)}|${reason}`;
  const stored = await client.historyLoadIssue.findMany({ where: { file } });
  const storedByKey = new Map(stored.map((issue) => [key(issue), issue]));
  const planned = new Set(issues.map(key));

  const staleIds = stored
    .filter((issue) => !planned.has(key(issue)))
    .map(({ id }) => id);
  if (staleIds.length > 0) {
    await client.historyLoadIssue.deleteMany({
      where: { id: { in: staleIds } },
    });
  }

  const data = (issue: LoadIssue) => ({
    file,
    rowNumber: issue.rowNumber,
    treatment: issue.treatment,
    reason: issue.reason,
    originalValue: issue.originalValue ?? null,
    correctedValue: issue.correctedValue ?? null,
    rawRow: issue.rawRow ?? null,
  });
  const fresh = issues.filter((issue) => !storedByKey.has(key(issue)));
  for (const batch of batches(fresh)) {
    await client.historyLoadIssue.createMany({ data: batch.map(data) });
  }

  for (const issue of issues) {
    const current = storedByKey.get(key(issue));
    const next = data(issue);
    if (
      current &&
      (current.treatment !== next.treatment ||
        current.originalValue !== next.originalValue ||
        current.correctedValue !== next.correctedValue ||
        current.rawRow !== next.rawRow)
    ) {
      await client.historyLoadIssue.update({
        where: { id: current.id },
        data: next,
      });
    }
  }
}

function receivableData(receivable: LegacyReceivable) {
  return {
    number: receivable.number,
    customerCode: receivable.customerCode,
    legacyOrderNumber: receivable.legacyOrderNumber,
    installment: receivable.installment,
    amountCents: receivable.amountCents,
    issuedAt: receivable.issuedAt,
    dueAt: receivable.dueAt,
    paidAt: receivable.paidAt,
    status: receivable.status,
    legacyRowText: receivable.legacyRowText,
    source: "SPREADSHEET" as const,
    erpOrderNumber: null,
    erpUpdatedAt: null,
  };
}

type StoredReceivable = Awaited<
  ReturnType<Client["receivable"]["findMany"]>
>[number];

function changed(
  stored: StoredReceivable,
  next: ReturnType<typeof receivableData>,
): boolean {
  return (
    stored.customerCode !== next.customerCode ||
    stored.legacyOrderNumber !== next.legacyOrderNumber ||
    stored.installment !== next.installment ||
    stored.amountCents !== next.amountCents ||
    stored.issuedAt.getTime() !== next.issuedAt.getTime() ||
    stored.dueAt.getTime() !== next.dueAt.getTime() ||
    (stored.paidAt?.getTime() ?? null) !== (next.paidAt?.getTime() ?? null) ||
    stored.status !== next.status ||
    stored.legacyRowText !== next.legacyRowText
  );
}

function lineChanged(stored: LegacyOrderLine, next: LegacyOrderLine): boolean {
  return (
    stored.rowNumber !== next.rowNumber ||
    stored.orderedAt.getTime() !== next.orderedAt.getTime() ||
    stored.customerCode !== next.customerCode ||
    stored.sellerCode !== next.sellerCode ||
    stored.legacySellerName !== next.legacySellerName ||
    stored.quantity !== next.quantity ||
    stored.unitPriceCents !== next.unitPriceCents ||
    stored.totalCents !== next.totalCents ||
    stored.status !== next.status ||
    stored.rowText !== next.rowText
  );
}

export class PrismaHistoryLoadRepository implements HistoryLoadRepository {
  constructor(private readonly database: Database) {}

  async hasSuccessfulErpSync(entity: ErpSyncEntity): Promise<boolean> {
    const runs = await this.database.syncRun.count({
      where: { type: "ERP_SYNC", entity, result: "SUCCESS" },
    });
    return runs > 0;
  }

  async hasRunningErpSync(): Promise<boolean> {
    const running = await this.database.syncRun.count({
      where: { type: "ERP_SYNC", result: "RUNNING" },
    });
    return running > 0;
  }

  listErpCustomers(): Promise<ErpOrderCustomerRef[]> {
    return this.database.customer.findMany({
      select: { code: true, legalName: true, sellerCode: true },
      orderBy: { code: "asc" },
    });
  }

  listErpProducts(): Promise<ErpProductRef[]> {
    return this.database.product.findMany({
      select: { code: true, description: true, unit: true },
      orderBy: { code: "asc" },
    });
  }

  async listErpReceivableNumbers(): Promise<ReadonlySet<number>> {
    const receivables = await this.database.receivable.findMany({
      where: { source: "ERP" },
      select: { number: true },
    });
    return new Set(receivables.map(({ number }) => number));
  }

  async saveCustomerRegister(
    plan: CustomerRegisterPlan,
    run: RunTimes,
  ): Promise<void> {
    await this.database.$transaction(async (tx) => {
      for (const { rowNumber, ...mapping } of plan.mappings) {
        await tx.legacyCustomerMapping.upsert({
          where: { rowNumber },
          create: { rowNumber, ...mapping },
          update: mapping,
        });
      }
      await replaceIssues(tx, "CUSTOMERS", plan.issues);
      await tx.syncRun.create({
        data: successfulRun("legacy-customers", plan.counts, run),
      });
    }, TRANSACTION_OPTIONS);
  }

  async saveReceivables(plan: ReceivablesPlan, run: RunTimes): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const stored = await tx.receivable.findMany({
        where: {
          number: { in: plan.receivables.map(({ number }) => number) },
        },
      });
      // A sync that started after the plan read the ERP numbers: the counts
      // would claim rows that are the ERP's, so nothing is written (RN-09, RN-16).
      if (stored.some(({ source }) => source === "ERP")) {
        throw new ErpChangedError();
      }
      const storedByNumber = new Map(stored.map((row) => [row.number, row]));

      const fresh = plan.receivables
        .filter(({ number }) => !storedByNumber.has(number))
        .map(receivableData);
      let inserted = 0;
      for (const batch of batches(fresh)) {
        const { count } = await tx.receivable.createMany({
          data: batch,
          skipDuplicates: true,
        });
        inserted += count;
      }
      // A number stored by a sync between the read above and the insert.
      if (inserted !== fresh.length) throw new ErpChangedError();

      for (const receivable of plan.receivables) {
        const current = storedByNumber.get(receivable.number);
        const next = receivableData(receivable);
        // A receivable from the ERP is never overwritten (RN-09).
        if (current?.source === "SPREADSHEET" && changed(current, next)) {
          await tx.receivable.updateMany({
            where: { number: receivable.number, source: "SPREADSHEET" },
            data: next,
          });
        }
      }

      await replaceIssues(tx, "RECEIVABLES", plan.issues);
      await tx.syncRun.create({
        data: successfulRun("legacy-receivables", plan.counts, run),
      });
    }, TRANSACTION_OPTIONS);
  }

  /**
   * Makes the stored legacy order lines equal the plan (design D5): inserts
   * new lines, updates changed ones in place, and removes lines no longer
   * planned. Nothing references these lines and they never feed credit.
   */
  async saveOrderLines(plan: OrdersPlan, run: RunTimes): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const stored = await tx.legacyOrderLine.findMany();
      const storedByKey = new Map(stored.map((line) => [lineKey(line), line]));
      const planned = new Set(plan.lines.map(lineKey));

      const staleIds = stored
        .filter((line) => !planned.has(lineKey(line)))
        .map(({ id }) => id);
      for (const batch of batches(staleIds)) {
        await tx.legacyOrderLine.deleteMany({ where: { id: { in: batch } } });
      }

      const fresh = plan.lines.filter(
        (line) => !storedByKey.has(lineKey(line)),
      );
      for (const batch of batches(fresh)) {
        await tx.legacyOrderLine.createMany({ data: batch });
      }

      for (const line of plan.lines) {
        const current = storedByKey.get(lineKey(line));
        if (current && lineChanged(current, line)) {
          await tx.legacyOrderLine.update({
            where: { id: current.id },
            data: line,
          });
        }
      }

      await replaceIssues(tx, "ORDERS", plan.issues);
      await tx.syncRun.create({
        data: successfulRun("legacy-orders", plan.counts, run),
      });
    }, TRANSACTION_OPTIONS);
  }

  async recordFailure(
    entity: HistoryLoadEntity,
    error: string,
    { startedAt, finishedAt }: RunTimes,
  ): Promise<void> {
    await this.database.syncRun.create({
      data: {
        type: "HISTORY_LOAD",
        entity,
        startedAt,
        finishedAt,
        result: "FAILURE",
        error,
      },
    });
  }
}
