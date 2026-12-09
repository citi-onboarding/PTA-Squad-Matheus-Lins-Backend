import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  customerTestEnvironment,
  evaluationTime,
} from "../../tests/support/customer-fixtures.js";
import type { AuthRepository } from "../modules/auth/auth.repository.js";
import { hashSessionToken } from "../modules/auth/session-token.js";
import type { Database } from "../shared/database/create-database.js";
import type {
  Role,
  SyncRunResult,
} from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const roles = ["ADMIN", "SELLER", "MANAGER", "FINANCE"] as const;
const sessionToken = (role: Role) => `erp-history-session-${role}`;
const start = new Date("2026-11-30T13:00:00Z");
const finish = new Date("2026-11-30T13:05:00Z");
const later = new Date("2026-11-30T14:00:00Z");
const sensitiveError =
  "unsafe upstream payload: authorization=secret-fixture; person@example.test";

const successful = {
  id: 1,
  type: "ERP_SYNC",
  entity: "customers",
  startedAt: start,
  finishedAt: finish,
  result: "SUCCESS",
  itemsRead: 14,
  itemsRejected: 1,
  error: null,
  cursorAt: start,
  itemsLoaded: null,
  itemsDiscarded: null,
  itemsPending: null,
} as const;

const rows = [
  {
    ...successful,
    id: 4,
    entity: "products",
    startedAt: later,
    finishedAt: null,
    result: "RUNNING",
    itemsRead: 0,
    itemsRejected: 0,
  },
  {
    ...successful,
    id: 3,
    startedAt: later,
    finishedAt: later,
    result: "FAILURE",
    itemsRead: 0,
    itemsRejected: 0,
    error: "rate limited",
  },
  {
    ...successful,
    id: 2,
    entity: "receivables",
    startedAt: later,
    finishedAt: later,
    result: "FAILURE",
    itemsRead: 2,
    itemsRejected: 2,
    error: sensitiveError,
  },
  successful,
] as const;

function setup() {
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) => {
      const role = roles.find(
        (candidate) => hash === hashSessionToken(sessionToken(candidate)),
      );
      const expired = hash === hashSessionToken("expired-sync-session");
      const revoked = hash === hashSessionToken("revoked-sync-session");
      return Promise.resolve(
        role || expired || revoked
          ? {
              id: 1,
              lastSeenAt: expired ? new Date(0) : evaluationTime(),
              revokedAt: revoked ? evaluationTime() : null,
              user: {
                id: 1,
                name: "Sync Tester",
                email: "sync-tester@example.test",
                role: role ?? "ADMIN",
                sellerCode: null,
                passwordHash: "unused",
                active: true,
              },
            }
          : null,
      );
    },
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };
  const fetchErp = vi.fn(() =>
    Promise.reject(new Error("Unexpected ERP request")),
  );
  vi.stubGlobal("fetch", fetchErp);

  interface Lookup {
    where: { entity: string; result?: SyncRunResult };
  }
  const findFirst = vi.fn(({ where }: Lookup) =>
    Promise.resolve(
      rows.find(
        (row) =>
          row.entity === where.entity &&
          (!where.result || row.result === where.result),
      ) ?? null,
    ),
  );
  const findMany = vi.fn(
    ({
      skip = 0,
      take = 50,
      select,
    }: {
      skip?: number;
      take?: number;
      select?: Record<string, boolean>;
    } = {}) => {
      const page = rows.slice(skip, skip + take);
      return Promise.resolve(
        select
          ? page.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(([field]) => select[field]),
              ),
            )
          : page,
      );
    },
  );
  const count = vi.fn(() => Promise.resolve(rows.length));
  const create = vi.fn(() =>
    Promise.reject(new Error("History must not create a run")),
  );
  const update = vi.fn(() =>
    Promise.reject(new Error("History must not update a run")),
  );
  const updateMany = vi.fn(() =>
    Promise.reject(new Error("History must not update runs")),
  );
  const delegates = {
    syncRun: { findFirst, findMany, count, create, update, updateMany },
  };
  const database = {
    ...delegates,
    $transaction: (
      work: Promise<unknown>[] | ((tx: typeof delegates) => Promise<unknown>),
    ) => (typeof work === "function" ? work(delegates) : Promise.all(work)),
  } as unknown as Database;

  const app = createApp({
    database,
    authRepository,
    now: evaluationTime,
    environment: customerTestEnvironment(),
  });
  return { app, findMany, count, create, update, updateMany, fetchErp };
}

afterEach(() => vi.unstubAllGlobals());

describe("F01 / US-001 / RN-08 / RN-14 GET /sync/runs", () => {
  it.each([
    ["missing", undefined],
    ["malformed", "Basic fixture"],
    ["unknown", "Bearer unknown-sync-session"],
    ["expired", "Bearer expired-sync-session"],
    ["revoked", "Bearer revoked-sync-session"],
  ])("returns 401 for a %s session", async (_kind, authorization) => {
    const { app, findMany, count } = setup();
    const call = request(app).get("/sync/runs");
    if (authorization) call.set("Authorization", authorization);

    await call.expect(401).expect("Content-Type", /application\/problem\+json/);
    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "returns 403 for %s",
    async (role) => {
      const { app, findMany, count } = setup();

      await request(app)
        .get("/sync/runs")
        .auth(sessionToken(role), { type: "bearer" })
        .expect(403)
        .expect("Content-Type", /application\/problem\+json/);
      expect(findMany).not.toHaveBeenCalled();
      expect(count).not.toHaveBeenCalled();
    },
  );

  it.each([
    "page=",
    "page=0",
    "page=-1",
    "page=1.5",
    "page=0x10",
    "page=1e2",
    "page=9007199254740992",
    "page=1&page=2",
    "pageSize=2",
    "unknown=1",
  ])("rejects an invalid query (%s)", async (query) => {
    const { app, findMany, count } = setup();

    await request(app)
      .get(`/sync/runs?${query}`)
      .auth(sessionToken("ADMIN"), { type: "bearer" })
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it("defaults to page one, projects run outcomes, and never calls the ERP or writes runs", async () => {
    const { app, fetchErp, create, update, updateMany } = setup();
    const response = await request(app)
      .get("/sync/runs")
      .auth(sessionToken("ADMIN"), { type: "bearer" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      page: 1,
      pageSize: 50,
      totalItems: 4,
      items: [
        {
          type: "ERP_SYNC",
          entity: "products",
          startedAt: later.toISOString(),
          finishedAt: null,
          result: "RUNNING",
          itemsRead: 0,
          itemsRejected: 0,
          error: null,
        },
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: later.toISOString(),
          finishedAt: later.toISOString(),
          result: "FAILURE",
          itemsRead: 0,
          itemsRejected: 0,
          error: "rate limited",
        },
        {
          type: "ERP_SYNC",
          entity: "receivables",
          startedAt: later.toISOString(),
          finishedAt: later.toISOString(),
          result: "FAILURE",
          itemsRead: 2,
          itemsRejected: 2,
          error: expect.stringMatching(/\S/),
        },
        {
          type: "ERP_SYNC",
          entity: "customers",
          startedAt: start.toISOString(),
          finishedAt: finish.toISOString(),
          result: "SUCCESS",
          itemsRead: 14,
          itemsRejected: 1,
          error: null,
        },
      ],
    });
    expect(response.text).not.toMatch(
      /unsafe upstream payload|secret-fixture|person@example\.test/,
    );
    expect(fetchErp).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("returns an empty page beyond the end", async () => {
    const { app } = setup();

    await request(app)
      .get("/sync/runs?page=2")
      .auth(sessionToken("ADMIN"), { type: "bearer" })
      .expect(200, { items: [], page: 2, pageSize: 50, totalItems: 4 });
  });
});

describe("F02 / US-002 / RN-15 GET /sync/status compatibility", () => {
  it.each(roles)(
    "preserves the latest attempt and last success for %s",
    async (role) => {
      const { app, fetchErp } = setup();
      await request(app)
        .get("/sync/status")
        .auth(sessionToken(role), { type: "bearer" })
        .expect(200, {
          customers: {
            lastSuccessAt: finish.toISOString(),
            lastAttemptAt: later.toISOString(),
            lastResult: "FAILURE",
          },
          products: {
            lastSuccessAt: null,
            lastAttemptAt: later.toISOString(),
            lastResult: "RUNNING",
          },
          receivables: {
            lastSuccessAt: null,
            lastAttemptAt: later.toISOString(),
            lastResult: "FAILURE",
          },
        });
      expect(fetchErp).not.toHaveBeenCalled();
    },
  );

  it("still requires authentication", async () => {
    const { app } = setup();

    await request(app).get("/sync/status").expect(401);
  });
});
