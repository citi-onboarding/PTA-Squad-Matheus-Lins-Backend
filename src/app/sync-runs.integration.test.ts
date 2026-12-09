import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  customerTestEnvironment,
  evaluationTime,
} from "../../tests/support/customer-fixtures.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import { hashSessionToken } from "../modules/auth/session-token.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import { createApp } from "./create-app.js";

const token = "f01-history-admin";
const early = new Date("2026-11-28T09:00:00Z");
const tied = new Date("2026-11-28T10:00:00Z");
const latest = new Date("2026-11-28T11:00:00Z");
const finish = new Date("2026-11-28T12:00:00Z");

let postgres: TestPostgres | undefined;
let database: Database;
let app: ReturnType<typeof createApp>;

function history(page?: number) {
  const query = page === undefined ? "" : `?page=${page}`;
  return request(app).get(`/sync/runs${query}`).auth(token, { type: "bearer" });
}

beforeAll(async () => {
  postgres = await startPostgres("f01_sync_runs_test");
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  const admin = await database.user.create({
    data: {
      name: "History Administrator",
      email: "history-admin@example.test",
      role: "ADMIN",
      passwordHash: "unused-by-session-fixture",
    },
  });
  await database.session.create({
    data: {
      userId: admin.id,
      tokenHash: hashSessionToken(token),
      lastSeenAt: evaluationTime(),
    },
  });
  app = createApp({
    database,
    environment: customerTestEnvironment(postgres.url),
    now: evaluationTime,
  });
});

beforeEach(async () => {
  await database.syncRun.deleteMany();
});

afterEach(() => vi.unstubAllGlobals());

afterAll(async () => {
  try {
    await database?.$disconnect();
  } finally {
    await postgres?.stop();
  }
});

describe("F01 / US-001 / RN-08 / RN-14 synchronization history against PostgreSQL", () => {
  it("paginates 52 eligible runs with descending times and IDs across a tie at the page boundary", async () => {
    const tiedRuns = Array.from(
      { length: 50 },
      (_, index) =>
        ({
          type: "ERP_SYNC",
          entity: index % 2 === 0 ? "customers" : "receivables",
          startedAt: tied,
          finishedAt: finish,
          result: "SUCCESS",
          itemsRead: index + 2,
          itemsRejected: index % 2,
        }) as const,
    );
    // The earliest run gets the highest ID, so sorting by ID alone cannot pass.
    await database.syncRun.createMany({
      data: [
        {
          type: "ERP_SYNC",
          entity: "products",
          startedAt: latest,
          result: "RUNNING",
          itemsRead: 52,
        },
        ...tiedRuns,
        {
          type: "HISTORY_LOAD",
          entity: "customers",
          startedAt: latest,
          finishedAt: finish,
          result: "SUCCESS",
          itemsRead: 999,
        },
        {
          type: "ERP_SYNC",
          entity: "products",
          startedAt: early,
          finishedAt: finish,
          result: "FAILURE",
          itemsRead: 1,
          itemsRejected: 1,
          error: "rate limited",
        },
      ],
    });

    const first = await history().expect(200);
    const second = await history(2).expect(200);
    await history(3).expect(200, {
      page: 3,
      pageSize: 50,
      totalItems: 52,
      items: [],
    });
    expect(first.body).toMatchObject({ page: 1, pageSize: 50, totalItems: 52 });
    expect(first.body.items).toHaveLength(50);
    expect(second.body).toEqual({
      page: 2,
      pageSize: 50,
      totalItems: 52,
      items: [
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: tied.toISOString(),
          finishedAt: finish.toISOString(),
          result: "SUCCESS",
          itemsRead: 2,
          itemsRejected: 0,
          error: null,
        },
        {
          type: "ERP_SYNC",
          entity: "products",
          startedAt: early.toISOString(),
          finishedAt: finish.toISOString(),
          result: "FAILURE",
          itemsRead: 1,
          itemsRejected: 1,
          error: "rate limited",
        },
      ],
    });
    expect(first.body.items).toEqual([
      {
        type: "ERP_SYNC",
        entity: "products",
        startedAt: latest.toISOString(),
        finishedAt: null,
        result: "RUNNING",
        itemsRead: 52,
        itemsRejected: 0,
        error: null,
      },
      ...tiedRuns
        .slice(1)
        .reverse()
        .map((row) => ({
          ...row,
          startedAt: tied.toISOString(),
          finishedAt: finish.toISOString(),
          error: null,
        })),
    ]);
    expect(
      await database.syncRun.count({ where: { type: "HISTORY_LOAD" } }),
    ).toBe(1);
  });

  it.each(["no rows", "only a historical load"] as const)(
    "returns an empty ERP history and zero eligible runs with %s",
    async (fixture) => {
      if (fixture === "only a historical load") {
        await database.syncRun.create({
          data: {
            type: "HISTORY_LOAD",
            entity: "orders",
            startedAt: latest,
            result: "SUCCESS",
          },
        });
      }

      await history().expect(200, {
        page: 1,
        pageSize: 50,
        totalItems: 0,
        items: [],
      });
      await history(Number.MAX_SAFE_INTEGER).expect(200, {
        page: Number.MAX_SAFE_INTEGER,
        pageSize: 50,
        totalItems: 0,
        items: [],
      });
    },
  );

  it("returns a safe failure summary and leaves persisted diagnostics and the ERP untouched", async () => {
    const diagnostics = [
      "Authorization: Bearer upstream-secret; DATABASE_URL=internal-value",
      "Private payload: accounting@example.test, trace ID vendor-extra",
    ];
    const stored = await Promise.all(
      diagnostics.map((error) =>
        database.syncRun.create({
          data: {
            type: "ERP_SYNC",
            entity: "products",
            startedAt: latest,
            finishedAt: finish,
            result: "FAILURE",
            itemsRead: 2,
            itemsRejected: 2,
            error,
            cursorAt: early,
          },
        }),
      ),
    );
    const fetchErp = vi.fn(() =>
      Promise.reject(new Error("Unexpected ERP request")),
    );
    vi.stubGlobal("fetch", fetchErp);
    const application = createApp({
      database,
      environment: customerTestEnvironment(postgres?.url),
      now: evaluationTime,
    });

    const response = await request(application)
      .get("/sync/runs")
      .auth(token, { type: "bearer" })
      .expect(200);
    expect(response.body).toEqual({
      page: 1,
      pageSize: 50,
      totalItems: 2,
      items: diagnostics.map(() => ({
        type: "ERP_SYNC",
        entity: "products",
        startedAt: latest.toISOString(),
        finishedAt: finish.toISOString(),
        result: "FAILURE",
        itemsRead: 2,
        itemsRejected: 2,
        error: expect.stringMatching(/\S/),
      })),
    });
    expect(response.body.items[0].error).toBe(response.body.items[1].error);
    expect(response.text).not.toMatch(
      /upstream-secret|DATABASE_URL|internal-value|accounting@example\.test|vendor-extra/,
    );
    expect(fetchErp).not.toHaveBeenCalled();
    expect(await database.syncRun.findMany({ orderBy: { id: "asc" } })).toEqual(
      stored.toSorted((first, second) => first.id - second.id),
    );
  });

  it("preserves status when a newer failed run follows the last successful ERP run", async () => {
    await database.syncRun.createMany({
      data: [
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: early,
          finishedAt: tied,
          result: "SUCCESS",
        },
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: tied,
          finishedAt: finish,
          result: "FAILURE",
          error: "rate limited",
        },
        {
          type: "HISTORY_LOAD",
          entity: "customers",
          startedAt: latest,
          finishedAt: finish,
          result: "SUCCESS",
        },
      ],
    });
    const neverSynchronized = {
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastResult: null,
    };

    await request(app)
      .get("/sync/status")
      .auth(token, { type: "bearer" })
      .expect(200, {
        customers: {
          lastSuccessAt: tied.toISOString(),
          lastAttemptAt: tied.toISOString(),
          lastResult: "FAILURE",
        },
        products: neverSynchronized,
        receivables: neverSynchronized,
      });
  });
});
