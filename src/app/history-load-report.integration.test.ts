import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import {
  CUSTOMER_HEADER,
  ORDER_HEADER,
  RECEIVABLE_HEADER,
  writeCsv,
  writeWorkbook,
} from "../../tests/support/legacy-files.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import {
  LEGACY_FILES,
  readCustomerRegister,
  readLegacyOrders,
  readReceivables,
} from "../modules/history-load/history-load.readers.js";
import { PrismaHistoryLoadRepository } from "../modules/history-load/history-load.repository.js";
import { HistoryLoadService } from "../modules/history-load/history-load.service.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// F12 (US-012, task #32): the administrator reads the history load report.
// A small, fictional load of the three spreadsheets runs through the real
// readers, service, and database first (F11).

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let dir = "";

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

const recifeMidnight = (date: string) => new Date(`${date}T00:00:00-03:00`);
const CLEAN_LINE =
  "894007;C0021;40480;1/3;2358,78;02/01/2025;01/02/2025;30/01/2025;pago";

const actors: Record<string, { role: Role; sellerCode: string | null }> = {
  admin: { role: "ADMIN", sellerCode: null },
  manager: { role: "MANAGER", sellerCode: null },
  seller: { role: "SELLER", sellerCode: "V01" },
  finance: { role: "FINANCE", sellerCode: null },
};
type Actor = keyof typeof actors;
const token = (actor: Actor) => `f12-session-${actor}`;

async function writeLegacyFiles(): Promise<void> {
  await writeWorkbook(dir, LEGACY_FILES.customers, 3, CUSTOMER_HEADER, [
    ["C0021", "Empresa Alfa Ltda", "", "", "", "", "R$ 10.000,00", "ok"],
    [],
    ["", "Empresa Beta Ltda", "", "", "", "", "187 mil", "Ativo"],
    ["", "Empresa Sem Cadastro Ltda", "", "", "", "", "1 mil", "Ativo"],
    ["TOTAL", "", "", "", "", "", 235000],
  ]);
  const cancelledLine = [
    40490,
    "07/01/2025",
    "Empresa Beta Ltda",
    "Carla",
    null,
    "Luminaria LED 18W",
    "19 un",
    "UN",
    125,
    null,
    "Cancelado",
  ];
  await writeWorkbook(dir, LEGACY_FILES.orders, 4, ORDER_HEADER, [
    [
      40480,
      new Date("2025-01-02T00:00:00.000Z"),
      "C0021",
      "Paty",
      "P00005",
      "Cabo flexivel 2,5mm 100m",
      2,
      "RL",
      60.87,
      { formula: "G5*I5" },
      "Faturado",
    ],
    cancelledLine,
    cancelledLine,
    cancelledLine,
    [],
    ["TOTAL"],
  ]);
  await writeCsv(
    dir,
    [
      RECEIVABLE_HEADER,
      CLEAN_LINE,
      "894008;;40490;1 de 3;R$ 325,50;45661;04-01-2025;;Em aberto",
      "894009;C0021;40480;2/3;-1200,00;02/01/2025;01/03/2025;;Estornado",
      "894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em aberto",
      CLEAN_LINE,
    ].join("\r\n"),
    LEGACY_FILES.receivables,
  );
}

function runLoad(): Promise<unknown> {
  const silent = { info: () => undefined, error: () => undefined };
  return new HistoryLoadService({
    files: {
      readCustomerRegister: () =>
        readCustomerRegister(join(dir, LEGACY_FILES.customers)),
      readOrders: () => readLegacyOrders(join(dir, LEGACY_FILES.orders)),
      readReceivables: () =>
        readReceivables(join(dir, LEGACY_FILES.receivables)),
    },
    repository: new PrismaHistoryLoadRepository(db()),
    clock: () => new Date(),
    logger: silent,
  }).run();
}

function app() {
  const sessions = new Map<string, StoredSession>();
  for (const [index, [actor, claims]] of Object.entries(actors).entries())
    sessions.set(createHash("sha256").update(token(actor)).digest("hex"), {
      id: index + 1,
      lastSeenAt: new Date(),
      revokedAt: null,
      user: {
        id: index + 1,
        name: `F12 ${actor}`,
        email: `${actor}@f12-report.test`,
        passwordHash: "unused",
        active: true,
        ...claims,
      },
    });
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };
  return createApp({
    database: db(),
    environment: customerTestEnvironment(postgres?.url),
    authRepository,
  });
}

const get = (path: string, actor: Actor = "admin") =>
  request(app())
    .get(path)
    .set("Authorization", `Bearer ${token(actor)}`);

const TREATMENT_RANK = { PENDING: 0, DISCARDED: 1, CORRECTED: 2 } as const;

beforeAll(async () => {
  postgres = await startPostgres("f12_history_report");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  dir = await mkdtemp(join(tmpdir(), "history-load-report-"));
  for (const [code, legalName] of [
    ["C0021", "Empresa Alfa Ltda"],
    ["C0022", "Empresa Beta Ltda"],
  ] as const)
    await db().customer.create({
      data: {
        code,
        legalName,
        cnpj: "00000000000000",
        city: "Recife",
        state: "PE",
        segment: "Construction",
        creditLimitCents: 5_000_000,
        sellerCode: "V01",
        registeredAt: recifeMidnight("2021-12-20"),
        status: "ACTIVE",
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  for (const [code, description, unit] of [
    ["P00005", "Cabo flexivel 2,5mm 100m", "RL"],
    ["P00051", "Luminaria LED 18W", "UN"],
  ] as const)
    await db().product.create({
      data: {
        code,
        description,
        category: "Electrical",
        unit,
        listPriceCents: 10_000,
        active: true,
        erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
      },
    });
  for (const entity of ["customers", "products", "receivables"])
    await db().syncRun.create({
      data: { type: "ERP_SYNC", entity, result: "SUCCESS" },
    });
  await writeLegacyFiles();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F12 / US-012 access to the history load report (RN-16)", () => {
  it("answers 401 without a session", async () => {
    await request(app()).get("/history-load/report").expect(401);
    await request(app()).get("/history-load/issues").expect(401);
  });

  it.each(["manager", "seller", "finance"] as const)(
    "answers 403 to %s",
    async (actor) => {
      for (const path of ["/history-load/report", "/history-load/issues"]) {
        const { body } = await get(path, actor).expect(403);
        expect(body).toMatchObject({ status: 403 });
        expect(body).not.toHaveProperty("files");
        expect(body).not.toHaveProperty("items");
      }
    },
  );
});

describe("F12 / US-012 before any load", () => {
  it("answers an empty report", async () => {
    const { body } = await get("/history-load/report").expect(200);
    expect(body).toEqual({ files: [] });
  });
});

describe("F12 / US-012 after the load", () => {
  beforeAll(async () => {
    await runLoad();
    // A second run, so the report must show the latest one.
    await runLoad();
  });

  it("shows the three files with the stored counts of their latest run", async () => {
    const { body } = await get("/history-load/report").expect(200);

    expect(
      body.files.map((file: { file: string; fileName: string }) => [
        file.file,
        file.fileName,
      ]),
    ).toEqual([
      ["CUSTOMERS", "Clientes - Comercial.xlsx"],
      ["ORDERS", "Pedidos 2025-2026 - Comercial.xlsx"],
      ["RECEIVABLES", "titulos.csv"],
    ]);
    for (const [file, entity] of [
      ["CUSTOMERS", "legacy-customers"],
      ["ORDERS", "legacy-orders"],
      ["RECEIVABLES", "legacy-receivables"],
    ] as const) {
      const latest = await db().syncRun.findFirstOrThrow({
        where: { type: "HISTORY_LOAD", entity },
        orderBy: { id: "desc" },
      });
      const shown = body.files.find(
        (entry: { file: string }) => entry.file === file,
      );
      expect(shown).toMatchObject({
        runId: latest.id,
        startedAt: latest.startedAt.toISOString(),
        finishedAt: latest.finishedAt?.toISOString(),
        result: latest.result,
        read: latest.itemsRead,
        loaded: latest.itemsLoaded,
        discarded: latest.itemsDiscarded,
        pending: latest.itemsPending,
      });
      expect(shown.read).toBe(shown.loaded + shown.discarded + shown.pending);
      const correctedRows = await db().historyLoadIssue.findMany({
        where: { file, treatment: "CORRECTED" },
        distinct: ["rowNumber"],
        select: { rowNumber: true },
      });
      expect(shown.corrected).toBe(correctedRows.length);
    }
  });

  it("groups each file's problems by treatment and reason, in Portuguese", async () => {
    const { body } = await get("/history-load/report").expect(200);

    for (const shown of body.files as {
      file: "CUSTOMERS" | "ORDERS" | "RECEIVABLES";
      byProblem: {
        treatment: keyof typeof TREATMENT_RANK;
        reason: string;
        reasonLabel: string;
        count: number;
      }[];
    }[]) {
      const stored = await db().historyLoadIssue.groupBy({
        by: ["treatment", "reason"],
        where: { file: shown.file },
        _count: { _all: true },
      });
      expect(shown.byProblem).toHaveLength(stored.length);
      for (const group of stored)
        expect(shown.byProblem).toContainEqual(
          expect.objectContaining({
            treatment: group.treatment,
            reason: group.reason,
            count: group._count._all,
          }),
        );
      const ranks = shown.byProblem.map(
        (problem) => TREATMENT_RANK[problem.treatment],
      );
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      for (const problem of shown.byProblem)
        expect(problem.reasonLabel).not.toBe(problem.reason);
    }
    // The orders file repeats Empresa Beta's line three times: the first is
    // found by name, the other two are exact duplicates.
    const orders = body.files.find(
      (entry: { file: string }) => entry.file === "ORDERS",
    );
    expect(orders.byProblem).toContainEqual({
      treatment: "DISCARDED",
      reason: "exact_duplicate",
      reasonLabel: "Linha repetida",
      count: 2,
    });
    expect(orders.byProblem).toContainEqual({
      treatment: "CORRECTED",
      reason: "customer_by_name",
      reasonLabel: "Cliente identificado pelo nome",
      count: 1,
    });
  });

  it("lists the issues pending first, then discarded, then corrected, by file and row", async () => {
    const { body } = await get("/history-load/issues").expect(200);

    expect(body).toMatchObject({ page: 1, pageSize: 50 });
    expect(body.total).toBe(await db().historyLoadIssue.count());
    const keys = (
      body.items as {
        treatment: keyof typeof TREATMENT_RANK;
        file: string;
        rowNumber: number;
      }[]
    ).map((item) => [
      TREATMENT_RANK[item.treatment],
      item.file,
      item.rowNumber,
    ]);
    expect(keys).toEqual(
      [...keys].sort(
        (a, b) =>
          Number(a[0]) - Number(b[0]) ||
          String(a[1]).localeCompare(String(b[1])) ||
          Number(a[2]) - Number(b[2]),
      ),
    );
  });

  it("shows an issue with its row, its reason in Portuguese, and the stored values", async () => {
    const stored = await db().historyLoadIssue.findFirstOrThrow({
      where: { file: "RECEIVABLES", treatment: "PENDING" },
      orderBy: { rowNumber: "asc" },
    });

    const { body } = await get(
      "/history-load/issues?file=RECEIVABLES&treatment=PENDING",
    ).expect(200);

    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items as { file: string; treatment: string }[])
      expect(item).toMatchObject({ file: "RECEIVABLES", treatment: "PENDING" });
    const rows = (body.items as { rowNumber: number }[]).map(
      (item) => item.rowNumber,
    );
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(body.items[0]).toEqual({
      id: stored.id,
      file: "RECEIVABLES",
      rowNumber: stored.rowNumber,
      treatment: "PENDING",
      reason: stored.reason,
      reasonLabel: expect.not.stringMatching(stored.reason),
      originalValue: stored.originalValue,
      correctedValue: stored.correctedValue,
      rawRow: stored.rawRow,
    });
  });

  it("filters by reason and pages by 50", async () => {
    await db().historyLoadIssue.createMany({
      data: Array.from({ length: 60 }, (_, index) => ({
        file: "CUSTOMERS" as const,
        rowNumber: 1000 + index,
        treatment: "DISCARDED" as const,
        reason: "blank_row",
      })),
    });
    const total = await db().historyLoadIssue.count({
      where: { file: "CUSTOMERS", reason: "blank_row" },
    });

    const { body } = await get(
      "/history-load/issues?file=CUSTOMERS&reason=blank_row&page=2",
    ).expect(200);

    expect(body).toMatchObject({ page: 2, pageSize: 50, total });
    expect(body.items).toHaveLength(total - 50);
    for (const item of body.items as { reason: string }[])
      expect(item.reason).toBe("blank_row");
  });

  it.each([
    ["an unknown file", "file=CONTRACTS", "file"],
    ["an unknown treatment", "treatment=IGNORED", "treatment"],
    ["an unknown reason", "reason=made_up", "reason"],
    ["page 0", "page=0", "page"],
  ])(
    "answers 400 to %s with the invalid field in errors",
    async (_label, query, field) => {
      const { body } = await get(`/history-load/issues?${query}`).expect(400);
      expect(body.errors).toContainEqual(
        expect.objectContaining({ path: field }),
      );
    },
  );

  it("publishes errors in the problem contract of the issues list", async () => {
    const { body } = await request(app()).get("/openapi.json").expect(200);

    expect(
      body.components.schemas.HistoryLoadProblem.properties,
    ).toHaveProperty("errors");
  });
});

// F12 (US-012, task #33): every pending and discarded issue keeps its raw row.
describe("F12 / US-012 each issue keeps its original row (RN-16)", () => {
  const TASK_LINE =
    "894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em aberto";

  beforeAll(async () => {
    await runLoad();
    await runLoad();
  });

  it("returns the whole line of the pending receivable whose customer is not in the ERP", async () => {
    const { body } = await get(
      "/history-load/issues?file=RECEIVABLES&reason=customer_not_in_erp",
    ).expect(200);

    expect(body.items).toEqual([
      expect.objectContaining({
        treatment: "PENDING",
        reasonLabel: "Cliente não está no ERP",
        originalValue: "C9999",
        rawRow: TASK_LINE,
      }),
    ]);
  });

  it("keeps the row of every pending or discarded issue of the three files, joined by ;", async () => {
    for (const [file, header] of [
      ["CUSTOMERS", CUSTOMER_HEADER],
      ["ORDERS", ORDER_HEADER],
      ["RECEIVABLES", RECEIVABLE_HEADER.split(";")],
    ] as const) {
      const issues = await db().historyLoadIssue.findMany({
        where: { file, treatment: { in: ["PENDING", "DISCARDED"] } },
      });
      expect(issues.length).toBeGreaterThan(0);
      for (const issue of issues)
        expect(issue.rawRow?.split(";")).toHaveLength(header.length);
    }
    const unmatched = await db().historyLoadIssue.findFirstOrThrow({
      where: { file: "CUSTOMERS", treatment: "PENDING" },
      orderBy: { rowNumber: "desc" },
    });
    expect(unmatched.rawRow).toContain("Empresa Sem Cadastro Ltda");
    const duplicate = await db().historyLoadIssue.findFirstOrThrow({
      where: { file: "ORDERS", reason: "exact_duplicate" },
    });
    expect(duplicate.rawRow).toContain("Empresa Beta Ltda");
    expect(duplicate.rawRow).toContain("Cancelado");
  });

  it("keeps no raw row for corrected issues", async () => {
    const corrected = await db().historyLoadIssue.findMany({
      where: { treatment: "CORRECTED" },
    });

    expect(corrected.length).toBeGreaterThan(0);
    for (const issue of corrected) expect(issue.rawRow).toBeNull();
  });

  it("gives the same counts on a second run, with no duplicated issue", async () => {
    for (const entity of [
      "legacy-customers",
      "legacy-orders",
      "legacy-receivables",
    ]) {
      const [last, previous] = await db().syncRun.findMany({
        where: { type: "HISTORY_LOAD", entity },
        orderBy: { id: "desc" },
        take: 2,
      });
      const counts = (run: typeof last) => [
        run?.itemsRead,
        run?.itemsLoaded,
        run?.itemsDiscarded,
        run?.itemsPending,
      ];
      expect(counts(last)).toEqual(counts(previous));
    }
    const issues = await db().historyLoadIssue.findMany({
      select: { file: true, rowNumber: true, reason: true },
    });
    const keys = issues.map(
      ({ file, rowNumber, reason }) => `${file}:${String(rowNumber)}:${reason}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("fills the raw row of issues stored without one when the load runs again", async () => {
    const before = await db().historyLoadIssue.findMany({
      where: { treatment: { in: ["PENDING", "DISCARDED"] } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    await db().historyLoadIssue.updateMany({ data: { rawRow: null } });

    await runLoad();

    const after = await db().historyLoadIssue.findMany({
      where: { treatment: { in: ["PENDING", "DISCARDED"] } },
      select: { id: true, rawRow: true },
      orderBy: { id: "asc" },
    });
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    for (const issue of after) expect(issue.rawRow).not.toBeNull();
  });

  it("returns a null raw row for an issue stored without one", async () => {
    await db().historyLoadIssue.create({
      data: {
        file: "RECEIVABLES",
        rowNumber: 9_999,
        treatment: "PENDING",
        reason: "unknown_status",
        originalValue: "Quitado?",
      },
    });

    const { body } = await get(
      "/history-load/issues?file=RECEIVABLES&reason=unknown_status",
    ).expect(200);

    expect(body.items).toEqual([
      expect.objectContaining({ rowNumber: 9_999, rawRow: null }),
    ]);
  });
});
