import { planCustomerRegister } from "./history-load.customers.js";
import type { RegisterRow } from "./history-load.customers.js";
import { buildOrderIndex } from "./history-load.orders-index.js";
import type { OrderRow } from "./history-load.orders-index.js";
import { HistoryFileError } from "./history-load.readers.js";
import { planReceivables } from "./history-load.receivables.js";
import type { ReceivableRow } from "./history-load.receivables.js";
import { ErpChangedError } from "./history-load.repository.js";
import type {
  ErpSyncEntity,
  HistoryLoadEntity,
  HistoryLoadRepository,
  RunTimes,
} from "./history-load.repository.js";
import type { LoadCounts } from "./history-load.types.js";

/** The legacy files, read by the readers; each read may throw `HistoryFileError`. */
export interface LegacyFiles {
  readCustomerRegister(): Promise<RegisterRow[]>;
  readOrders(): Promise<OrderRow[]>;
  readReceivables(): Promise<ReceivableRow[]>;
}

/** The only log calls the service makes; pino's logger satisfies it. */
export interface HistoryLoadLogger {
  info(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export interface HistoryLoadDependencies {
  files: LegacyFiles;
  repository: HistoryLoadRepository;
  clock: () => Date;
  logger: HistoryLoadLogger;
}

export interface FileResult {
  entity: HistoryLoadEntity;
  counts: LoadCounts;
}

export type HistoryLoadOutcome =
  | { status: "completed"; results: FileResult[] }
  | { status: "failed"; entity: HistoryLoadEntity; error: string }
  | { status: "erp-sync-required"; missing: ErpSyncEntity[] }
  | { status: "erp-sync-running" };

const ERP_SYNC_ENTITIES: readonly ErpSyncEntity[] = [
  "customers",
  "receivables",
];

interface LegacyRows {
  register: RegisterRow[];
  orders: OrderRow[];
  receivables: ReceivableRow[];
}

/** A rejected file, tagged with the history-load run it belongs to. */
class FileFailure extends Error {
  constructor(
    readonly entity: HistoryLoadEntity,
    readonly rejected: HistoryFileError,
  ) {
    super(rejected.message);
  }
}

/** Runs a read, tagging a rejected file with its entity; other errors pass through. */
async function readFor<T>(
  entity: HistoryLoadEntity,
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw error instanceof HistoryFileError
      ? new FileFailure(entity, error)
      : error;
  }
}

/** Loads the customer register, then the receivables (design D2). */
export class HistoryLoadService {
  constructor(private readonly dependencies: HistoryLoadDependencies) {}

  async run(): Promise<HistoryLoadOutcome> {
    const { repository, clock, logger } = this.dependencies;
    const startedAt = clock();

    let rows: LegacyRows;
    try {
      rows = await this.readFiles();
    } catch (error) {
      if (!(error instanceof FileFailure)) throw error;
      return this.reject(error.entity, error.message, startedAt, {
        file: error.rejected.file,
      });
    }

    const missing = await this.missingErpSyncs();
    if (missing.length > 0) {
      logger.error({ missing }, "history load needs a successful ERP sync");
      return { status: "erp-sync-required", missing };
    }
    if (await repository.hasRunningErpSync()) {
      logger.error({}, "history load waits for the running ERP sync");
      return { status: "erp-sync-running" };
    }

    const erpCustomers = await repository.listErpCustomers();
    const customers = await this.loadFile(
      "legacy-customers",
      () => planCustomerRegister(rows.register, erpCustomers),
      (plan, run) => repository.saveCustomerRegister(plan, run),
    );

    const erpReceivableNumbers = await repository.listErpReceivableNumbers();
    const receivablesStartedAt = clock();
    let receivables: FileResult;
    try {
      receivables = await this.loadFile(
        "legacy-receivables",
        () =>
          planReceivables(rows.receivables, {
            orderIndex: buildOrderIndex(rows.orders, erpCustomers),
            erpCustomerCodes: new Set(erpCustomers.map(({ code }) => code)),
            erpReceivableNumbers,
          }),
        (plan, run) => repository.saveReceivables(plan, run),
      );
    } catch (error) {
      if (!(error instanceof ErpChangedError)) throw error;
      return this.reject(
        "legacy-receivables",
        error.message,
        receivablesStartedAt,
      );
    }

    return { status: "completed", results: [customers, receivables] };
  }

  /** Records a FAILURE run of the file, logs only its entity, and returns `failed`. */
  private async reject(
    entity: HistoryLoadEntity,
    message: string,
    startedAt: Date,
    details: { file?: string } = {},
  ): Promise<HistoryLoadOutcome> {
    const { repository, clock, logger } = this.dependencies;
    await repository.recordFailure(entity, message, {
      startedAt,
      finishedAt: clock(),
    });
    logger.error({ entity, ...details }, "history load file rejected");
    return { status: "failed", entity, error: message };
  }

  /** Reads every file before any write; the customer file belongs to the customer run. */
  private async readFiles(): Promise<LegacyRows> {
    const { files } = this.dependencies;
    return {
      register: await readFor("legacy-customers", () =>
        files.readCustomerRegister(),
      ),
      orders: await readFor("legacy-receivables", () => files.readOrders()),
      receivables: await readFor("legacy-receivables", () =>
        files.readReceivables(),
      ),
    };
  }

  private async missingErpSyncs(): Promise<ErpSyncEntity[]> {
    const missing: ErpSyncEntity[] = [];
    for (const entity of ERP_SYNC_ENTITIES) {
      if (!(await this.dependencies.repository.hasSuccessfulErpSync(entity))) {
        missing.push(entity);
      }
    }
    return missing;
  }

  /** Plans one file, saves it with its run times, and logs only its counts. */
  private async loadFile<Plan extends { counts: LoadCounts }>(
    entity: HistoryLoadEntity,
    plan: () => Plan,
    save: (plan: Plan, run: RunTimes) => Promise<void>,
  ): Promise<FileResult> {
    const { clock, logger } = this.dependencies;
    const startedAt = clock();
    const planned = plan();
    await save(planned, { startedAt, finishedAt: clock() });
    logger.info({ entity, ...planned.counts }, "history load file finished");
    return { entity, counts: planned.counts };
  }
}
