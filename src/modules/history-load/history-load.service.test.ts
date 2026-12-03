import { describe, expect, it } from "vitest";

import type {
  CustomerRegisterPlan,
  RegisterRow,
} from "./history-load.customers.js";
import type { OrderRow } from "./history-load.orders-index.js";
import { HistoryFileError } from "./history-load.readers.js";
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
import { HistoryLoadService } from "./history-load.service.js";
import type { HistoryLoadLogger, LegacyFiles } from "./history-load.service.js";
import type { ErpCustomerRef } from "./history-load.types.js";

const LEGAL_NAME = "Empresa Alfa Ltda";
const RAW_LINE =
  "894007;C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago";

const registerRows: RegisterRow[] = [
  {
    rowNumber: 4,
    code: "C0021",
    legalName: LEGAL_NAME,
    status: "Ativo",
    cells: ["C0021", LEGAL_NAME, "Ativo"],
  },
];

const orderRows: OrderRow[] = [
  { rowNumber: 5, orderNumber: "40480", customer: "C0021" },
];

const receivableRows: ReceivableRow[] = [
  {
    rowNumber: 2,
    rawLine: RAW_LINE,
    cells: {
      id_titulo: "894007",
      id_cliente: "",
      num_pedido: "40480",
      parcela: "1/3",
      valor: "2358,78",
      data_emissao: "02/01/2025",
      data_vencimento: "01/02/2025",
      data_pagamento: "30/01/2025",
      status: "pago",
    },
  },
];

class FakeFiles implements LegacyFiles {
  constructor(private readonly failing?: HistoryFileError) {}

  private read<T>(file: string, rows: T[]): Promise<T[]> {
    if (this.failing?.file === file) return Promise.reject(this.failing);
    return Promise.resolve(rows);
  }

  readCustomerRegister() {
    return this.read("Clientes - Comercial.xlsx", registerRows);
  }

  readOrders() {
    return this.read("Pedidos 2025-2026 - Comercial.xlsx", orderRows);
  }

  readReceivables() {
    return this.read("titulos.csv", receivableRows);
  }
}

class FakeRepository implements HistoryLoadRepository {
  readonly writes: string[] = [];
  readonly failures: { entity: HistoryLoadEntity; error: string }[] = [];
  customerPlan: CustomerRegisterPlan | undefined;
  receivablesPlan: ReceivablesPlan | undefined;
  readonly runs: RunTimes[] = [];
  syncRunning = false;

  constructor(
    private readonly syncedEntities: readonly ErpSyncEntity[] = [
      "customers",
      "receivables",
    ],
  ) {}

  hasSuccessfulErpSync(entity: ErpSyncEntity) {
    return Promise.resolve(this.syncedEntities.includes(entity));
  }

  hasRunningErpSync() {
    return Promise.resolve(this.syncRunning);
  }

  listErpCustomers(): Promise<ErpCustomerRef[]> {
    return Promise.resolve([{ code: "C0021", legalName: LEGAL_NAME }]);
  }

  listErpReceivableNumbers(): Promise<ReadonlySet<number>> {
    return Promise.resolve(new Set([900500]));
  }

  saveCustomerRegister(plan: CustomerRegisterPlan, run: RunTimes) {
    this.writes.push("customers");
    this.customerPlan = plan;
    this.runs.push(run);
    return Promise.resolve();
  }

  saveReceivables(plan: ReceivablesPlan, run: RunTimes) {
    this.writes.push("receivables");
    this.receivablesPlan = plan;
    this.runs.push(run);
    return Promise.resolve();
  }

  recordFailure(entity: HistoryLoadEntity, error: string) {
    this.writes.push(`failure:${entity}`);
    this.failures.push({ entity, error });
    return Promise.resolve();
  }
}

class FakeLogger implements HistoryLoadLogger {
  readonly lines: { details: Record<string, unknown>; message: string }[] = [];

  info(details: Record<string, unknown>, message: string) {
    this.lines.push({ details, message });
  }

  error(details: Record<string, unknown>, message: string) {
    this.lines.push({ details, message });
  }
}

function service(files: LegacyFiles, repository: HistoryLoadRepository) {
  let tick = Date.parse("2026-12-02T12:00:00.000Z");
  const logger = new FakeLogger();
  return {
    logger,
    service: new HistoryLoadService({
      files,
      repository,
      clock: () => new Date((tick += 1_000)),
      logger,
    }),
  };
}

describe("F11 / US-011 history load", () => {
  it("stops before any write while an ERP sync is running (ADR 0006)", async () => {
    const repository = new FakeRepository();
    repository.syncRunning = true;

    const outcome = await service(new FakeFiles(), repository).service.run();

    expect(outcome).toEqual({ status: "erp-sync-running" });
    expect(repository.writes).toEqual([]);
  });

  it("records a FAILURE run when the ERP data changes while the receivables are written", async () => {
    const repository = new FakeRepository();
    repository.saveReceivables = () => Promise.reject(new ErpChangedError());

    await expect(
      service(new FakeFiles(), repository).service.run(),
    ).resolves.toEqual({
      status: "failed",
      entity: "legacy-receivables",
      error: "ERP data changed during the load; run it again",
    });
    expect(repository.writes).toEqual([
      "customers",
      "failure:legacy-receivables",
    ]);
    expect(repository.failures).toEqual([
      {
        entity: "legacy-receivables",
        error: "ERP data changed during the load; run it again",
      },
    ]);
  });

  it("loads the register, then the receivables, and returns the counts of each file", async () => {
    const repository = new FakeRepository();

    const outcome = await service(new FakeFiles(), repository).service.run();

    expect(outcome).toEqual({
      status: "completed",
      results: [
        {
          entity: "legacy-customers",
          counts: { read: 1, loaded: 1, discarded: 0, pending: 0 },
        },
        {
          entity: "legacy-receivables",
          counts: { read: 1, loaded: 1, discarded: 0, pending: 0 },
        },
      ],
    });
    expect(repository.writes).toEqual(["customers", "receivables"]);
    expect(repository.customerPlan?.mappings).toMatchObject([
      { rowNumber: 4, customerCode: "C0021" },
    ]);
    expect(repository.receivablesPlan?.receivables).toMatchObject([
      { number: 894007, customerCode: "C0021", legacyOrderNumber: 40480 },
    ]);
    for (const { startedAt, finishedAt } of repository.runs) {
      expect(startedAt.getTime()).toBeLessThan(finishedAt.getTime());
    }
  });

  it.each([
    ["Clientes - Comercial.xlsx", "legacy-customers"],
    ["Pedidos 2025-2026 - Comercial.xlsx", "legacy-receivables"],
    ["titulos.csv", "legacy-receivables"],
  ] as const)(
    "stops before any write when %s is missing and records a FAILURE run for %s",
    async (file, entity) => {
      const repository = new FakeRepository();
      const error = new HistoryFileError(file, `${file} is missing`);

      const outcome = await service(
        new FakeFiles(error),
        repository,
      ).service.run();

      expect(outcome).toEqual({
        status: "failed",
        entity,
        error: `${file} is missing`,
      });
      expect(repository.writes).toEqual([`failure:${entity}`]);
      expect(repository.failures).toEqual([
        { entity, error: `${file} is missing` },
      ]);
    },
  );

  it("stops before any write without a successful ERP sync of receivables", async () => {
    const repository = new FakeRepository(["customers"]);

    const outcome = await service(new FakeFiles(), repository).service.run();

    expect(outcome).toEqual({
      status: "erp-sync-required",
      missing: ["receivables"],
    });
    expect(repository.writes).toEqual([]);
  });

  it("logs the counts of each file and never a row content or company name", async () => {
    const { service: load, logger } = service(
      new FakeFiles(),
      new FakeRepository(),
    );

    await load.run();

    expect(logger.lines.map(({ details }) => details)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity: "legacy-customers", loaded: 1 }),
        expect.objectContaining({ entity: "legacy-receivables", loaded: 1 }),
      ]),
    );
    const logged = JSON.stringify(logger.lines);
    expect(logged).not.toContain(LEGAL_NAME);
    expect(logged).not.toContain(RAW_LINE);
  });

  it("rethrows an error that is not a file error, without recording a failure", async () => {
    const repository = new FakeRepository();
    repository.saveReceivables = () =>
      Promise.reject(new Error("database is down"));

    await expect(
      service(new FakeFiles(), repository).service.run(),
    ).rejects.toThrow("database is down");
    expect(repository.failures).toEqual([]);
  });
});
