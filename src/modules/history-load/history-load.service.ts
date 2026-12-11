import { planCustomerRegister } from "./history-load.customers.js";
import type {
  CustomerRegisterPlan,
  RegisterRow,
} from "./history-load.customers.js";
import { buildOrderIndex } from "./history-load.orders-index.js";
import { planOrders, receivableTotalsByOrder } from "./history-load.orders.js";
import type {
  ErpOrderCustomerRef,
  OrderLineRow,
} from "./history-load.orders.js";
import { HistoryFileError } from "./history-load.readers.js";
import { planReceivables } from "./history-load.receivables.js";
import type {
  ReceivableRow,
  ReceivablesPlan,
} from "./history-load.receivables.js";
import { ErpChangedError } from "./history-load.repository.js";
import type {
  ErpSyncEntity,
  HistoryLoadEntity,
  HistoryLoadRepository,
  RunTimes,
} from "./history-load.repository.js";
import { withRawRows } from "./history-load.types.js";
import type { LoadCounts } from "./history-load.types.js";

/** The legacy files, read by the readers; each read may throw `HistoryFileError`. */
export interface LegacyFiles {
  readCustomerRegister(): Promise<RegisterRow[]>;
  readOrders(): Promise<OrderLineRow[]>;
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
  /** Only for the orders: sales of the INVOICED lines, in cents. */
  salesTotalCents?: number;
}

export type HistoryLoadOutcome =
  | { status: "completed"; results: FileResult[] }
  | { status: "failed"; entity: HistoryLoadEntity; error: string }
  | { status: "erp-sync-required"; missing: ErpSyncEntity[] }
  | { status: "erp-sync-running" };

const ERP_SYNC_ENTITIES: readonly ErpSyncEntity[] = [
  "customers",
  "products",
  "receivables",
];

/** Legacy customer code → ERP customer code, from the register's mappings. */
function customerMappingsOf(
  register: CustomerRegisterPlan,
): ReadonlyMap<string, string> {
  return new Map(
    register.mappings.flatMap(({ legacyCode, customerCode }) =>
      legacyCode === null
        ? []
        : [[legacyCode.trim().toUpperCase(), customerCode] as const],
    ),
  );
}

/** The result of one loaded file and the plan that was written. */
interface LoadedFile<Plan> {
  result: FileResult;
  plan: Plan;
}

interface LegacyRows {
  register: RegisterRow[];
  orders: OrderLineRow[];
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

/** Loads the customer register, then the receivables, then the orders (design D2, D1). */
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
    const { result: customers, plan: register } = await this.loadFile(
      "legacy-customers",
      () =>
        withRawRows(
          planCustomerRegister(rows.register, erpCustomers),
          new Map(
            rows.register.map(({ rowNumber, cells }) => [
              rowNumber,
              cells.join(";"),
            ]),
          ),
        ),
      (plan, run) => repository.saveCustomerRegister(plan, run),
    );

    const erpReceivableNumbers = await repository.listErpReceivableNumbers();
    const receivablesStartedAt = clock();
    let receivables: LoadedFile<ReceivablesPlan>;
    try {
      receivables = await this.loadFile(
        "legacy-receivables",
        () =>
          withRawRows(
            planReceivables(rows.receivables, {
              orderIndex: buildOrderIndex(
                rows.orders.map(({ rowNumber, cells }) => ({
                  rowNumber,
                  orderNumber: cells["Nº Pedido"],
                  customer: cells.Cliente,
                })),
                erpCustomers,
              ),
              erpCustomerCodes: new Set(erpCustomers.map(({ code }) => code)),
              erpReceivableNumbers,
            }),
            rawLinesOf(rows.receivables),
          ),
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

    const orders = await this.loadOrders(
      rows.orders,
      erpCustomers,
      register,
      receivables.plan,
    );

    return {
      status: "completed",
      results: [customers, receivables.result, orders],
    };
  }

  /**
   * Plans the orders with the register's mappings and the receivables written
   * in this run (design D1, D4), saves them, and adds the sales total.
   */
  private async loadOrders(
    rows: readonly OrderLineRow[],
    erpCustomers: readonly ErpOrderCustomerRef[],
    register: CustomerRegisterPlan,
    receivables: ReceivablesPlan,
  ): Promise<FileResult> {
    const { repository } = this.dependencies;
    const erpProducts = await repository.listErpProducts();
    const { result, plan } = await this.loadFile(
      "legacy-orders",
      () =>
        withRawRows(
          planOrders(rows, {
            erpCustomers,
            customerMappings: customerMappingsOf(register),
            erpProducts,
            receivablesByOrder: receivableTotalsByOrder(
              receivables.receivables,
            ),
          }),
          rawLinesOf(rows),
        ),
      (planned, run) => repository.saveOrderLines(planned, run),
    );
    return { ...result, salesTotalCents: plan.salesTotalCents };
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
      orders: await readFor("legacy-orders", () => files.readOrders()),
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
  ): Promise<LoadedFile<Plan>> {
    const { clock, logger } = this.dependencies;
    const startedAt = clock();
    const planned = plan();
    await save(planned, { startedAt, finishedAt: clock() });
    logger.info({ entity, ...planned.counts }, "history load file finished");
    return { result: { entity, counts: planned.counts }, plan: planned };
  }
}

/** The text of each row, by row number, as the reader kept it (F12 #33). */
function rawLinesOf(
  rows: readonly { rowNumber: number; rawLine: string }[],
): Map<number, string> {
  return new Map(rows.map(({ rowNumber, rawLine }) => [rowNumber, rawLine]));
}
