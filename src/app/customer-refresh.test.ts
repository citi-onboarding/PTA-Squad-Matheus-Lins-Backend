import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  customerTestEnvironment,
  customers,
  evaluationTime,
  receivables,
} from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type { RefreshCustomer } from "../shared/customer-refresh.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

/**
 * F03 / US-003: `POST /customers/:code/refresh` and the `lastUpdatedAt` of the
 * customer detail. The app, authentication, portfolio rule, credit rule, and
 * customer repository are real; only the database delegates and the ERP
 * refresh (built from the F06 refresher in production) are substituted.
 */

const actors = {
  seller: { role: "SELLER", sellerCode: "V01" },
  manager: { role: "MANAGER", sellerCode: null },
  finance: { role: "FINANCE", sellerCode: null },
  admin: { role: "ADMIN", sellerCode: "V01" },
  unassigned: { role: "SELLER", sellerCode: null },
} satisfies Record<string, { role: Role; sellerCode: string | null }>;

type Actor = keyof typeof actors;
type SyncEntity = "customers" | "receivables";
type CustomerRow = Omit<
  (typeof customers)[keyof typeof customers],
  "status" | "sellerCode" | "syncedAt"
> & { status: string; sellerCode: string; syncedAt: Date };
type ReceivableRow = Omit<
  (typeof receivables)[keyof typeof receivables],
  "number" | "amountCents" | "status"
> & { number: number; amountCents: number; status: string };

const token = (actor: Actor) => `f03-refresh-${actor}`;
const refreshPath = (code: string) =>
  `/customers/${encodeURIComponent(code)}/refresh`;
const detailPath = (code: string) => `/customers/${encodeURIComponent(code)}`;

function setup({
  syncedAt,
  runs = {},
}: {
  /** Overrides every customer's `syncedAt`. */
  syncedAt?: Date;
  /** `finishedAt` of the last successful run per entity; absent means none. */
  runs?: Partial<Record<SyncEntity, Date>>;
} = {}) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors)) {
    sessions.set(
      createHash("sha256")
        .update(token(actor as Actor))
        .digest("hex"),
      {
        id: 1,
        lastSeenAt: evaluationTime(),
        revokedAt: null,
        user: {
          id: 1,
          name: "Refresh tester",
          email: "refresh-tester@example.test",
          passwordHash: "unused",
          ...claims,
        },
      },
    );
  }
  const authRepository: AuthRepository = {
    findUserByEmail: () => Promise.resolve(null),
    findUserById: () => Promise.resolve(null),
    createSession: () => Promise.resolve(),
    findSessionByTokenHash: (hash) =>
      Promise.resolve(sessions.get(hash) ?? null),
    touchSession: () => Promise.resolve(),
    revokeSession: () => Promise.resolve(),
  };

  // Mutable stored state, so a fake refresh can change it as the real one does.
  const rows: CustomerRow[] = Object.values(customers).map((customer) => ({
    ...customer,
    ...(syncedAt && { syncedAt }),
  }));
  const titles: ReceivableRow[] = Object.values(receivables).map((title) => ({
    ...title,
  }));

  const delegates = {
    customer: {
      findMany: ({ where }: { where?: { sellerCode?: string } } = {}) =>
        Promise.resolve(
          rows.filter(
            (row) =>
              where?.sellerCode === undefined ||
              row.sellerCode === where.sellerCode,
          ),
        ),
      findUnique: ({ where }: { where: { code: string } }) =>
        Promise.resolve(rows.find((row) => row.code === where.code) ?? null),
    },
    receivable: {
      findMany: ({
        where,
      }: {
        where: {
          customerCode: string | { in: string[] };
          status?: { in: string[] };
        };
      }) => {
        const codes =
          typeof where.customerCode === "string"
            ? [where.customerCode]
            : where.customerCode.in;
        return Promise.resolve(
          titles.filter(
            ({ customerCode, status }) =>
              codes.includes(customerCode) &&
              (where.status?.in.includes(status) ?? true),
          ),
        );
      },
    },
    syncRun: {
      findFirst: ({ where }: { where: { entity: SyncEntity } }) => {
        const finishedAt = runs[where.entity];
        return Promise.resolve(finishedAt ? { finishedAt } : null);
      },
    },
  };
  const database = {
    ...delegates,
    $transaction: (run: (tx: typeof delegates) => Promise<unknown>) =>
      run(delegates),
  } as unknown as Database;

  const refreshCustomer = vi.fn<RefreshCustomer>();
  /** Makes the fake refresh store `change` and answer `refreshed`. */
  function erpAnswers(change: (row: CustomerRow) => void = () => undefined) {
    refreshCustomer.mockImplementation((code) => {
      const row = rows.find((candidate) => candidate.code === code);
      if (!row) return Promise.resolve({ status: "not-found" });
      change(row);
      row.syncedAt = evaluationTime();
      return Promise.resolve({
        status: "refreshed",
        customerStatus: row.status as "ACTIVE",
        availableLimitCents: 0,
      });
    });
  }

  const app = createApp({
    database,
    authRepository,
    refreshCustomer,
    now: evaluationTime,
    environment: customerTestEnvironment(),
  });

  return {
    refresh: (code: string, actor: Actor = "seller") =>
      request(app)
        .post(refreshPath(code))
        .set("Authorization", `Bearer ${token(actor)}`),
    get: (code: string, actor: Actor = "seller") =>
      request(app)
        .get(detailPath(code))
        .set("Authorization", `Bearer ${token(actor)}`),
    raw: (code: string) => request(app).post(refreshPath(code)),
    refreshCustomer,
    erpAnswers,
    rows,
    titles,
  };
}

describe("F03 / US-003 / RN-01 / RN-08 refresh one customer from the ERP", () => {
  it("answers 200 with the recalculated detail and the refresh time", async () => {
    const { refresh, refreshCustomer, erpAnswers } = setup();
    erpAnswers();

    await refresh(customers.own.code).expect(200, {
      code: customers.own.code,
      legalName: customers.own.legalName,
      cnpj: customers.own.cnpj,
      city: "Recife",
      state: "PE",
      sellerCode: "V01",
      status: "ACTIVE",
      availableLimitCents: 250_000,
      segment: "Electrical",
      registeredAt: "2024-01-12T03:00:00.000Z",
      creditLimitCents: 1_000_000,
      openAmountCents: 500_000,
      overdueAmountCents: 250_000,
      overdueReceivables: [
        {
          number: 9001,
          installment: "1/2",
          amountCents: 250_000,
          dueAt: "2026-11-20T03:00:00.000Z",
          daysOverdue: 10,
        },
      ],
      lastUpdatedAt: "2026-11-30T15:00:00.000Z",
    });
    expect(refreshCustomer).toHaveBeenCalledExactlyOnceWith(customers.own.code);
  });

  it("includes a receivable the ERP added, in the answer and in the next detail", async () => {
    const { refresh, get, erpAnswers, titles } = setup();
    erpAnswers(() => {
      titles.push({
        ...receivables.overdue,
        number: 9100,
        amountCents: 100_000,
      });
    });

    const refreshed = await refresh(customers.own.code).expect(200);
    expect(refreshed.body).toMatchObject({
      availableLimitCents: 150_000,
      openAmountCents: 500_000,
      overdueAmountCents: 350_000,
    });
    expect(
      refreshed.body.overdueReceivables.map(
        ({ number }: { number: number }) => number,
      ),
    ).toEqual([9001, 9100]);

    const detail = await get(customers.own.code).expect(200);
    expect(detail.body).toMatchObject({
      availableLimitCents: 150_000,
      openAmountCents: 500_000,
      overdueAmountCents: 350_000,
    });
  });

  it("returns the status the ERP reported", async () => {
    const { refresh, erpAnswers } = setup();
    erpAnswers((row) => {
      row.status = "BLOCKED";
    });

    const response = await refresh(customers.own.code).expect(200);
    expect(response.body.status).toBe("BLOCKED");
  });

  it("answers 403 when the ERP moved the customer to another portfolio", async () => {
    const { refresh, erpAnswers, rows } = setup();
    erpAnswers((row) => {
      row.sellerCode = "V02";
    });

    const response = await refresh(customers.own.code)
      .expect(403)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body).not.toHaveProperty("availableLimitCents");
    expect(
      rows.find(({ code }) => code === customers.own.code)?.sellerCode,
    ).toBe("V02");
  });

  it.each(["manager", "finance"] as const)(
    "lets %s refresh a customer of any portfolio",
    async (actor) => {
      const { refresh, erpAnswers } = setup();
      erpAnswers();

      const response = await refresh(customers.other.code, actor).expect(200);
      expect(response.body.code).toBe(customers.other.code);
    },
  );

  it("refuses another seller's customer with 403 before calling the ERP", async () => {
    const { refresh, refreshCustomer } = setup();

    const response = await refresh(customers.other.code)
      .expect(403)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.text).not.toContain(customers.other.cnpj);
    expect(response.body).not.toHaveProperty("availableLimitCents");
    expect(refreshCustomer).not.toHaveBeenCalled();
  });

  it.each(["admin", "unassigned"] as const)(
    "refuses %s with 403 before calling the ERP",
    async (actor) => {
      const { refresh, refreshCustomer } = setup();

      await refresh(customers.own.code, actor)
        .expect(403)
        .expect("Content-Type", /application\/problem\+json/);
      expect(refreshCustomer).not.toHaveBeenCalled();
    },
  );

  it("answers 404 for a code that is not stored, without calling the ERP", async () => {
    const { refresh, refreshCustomer } = setup();

    const response = await refresh("CLI-UNKNOWN")
      .expect(404)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body.detail).toBe("The customer was not found.");
    expect(refreshCustomer).not.toHaveBeenCalled();
  });

  it("answers 404 when the ERP no longer has the customer", async () => {
    const { refresh, refreshCustomer, rows } = setup();
    refreshCustomer.mockResolvedValue({ status: "not-found" });
    const before = structuredClone(rows);

    const response = await refresh(customers.own.code)
      .expect(404)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body.detail).toBe("The customer was not found.");
    expect(refreshCustomer).toHaveBeenCalledExactlyOnceWith(customers.own.code);
    expect(rows).toEqual(before);
  });

  it("answers 401 without a session", async () => {
    await setup()
      .raw(customers.own.code)
      .expect(401)
      .expect("Content-Type", /application\/problem\+json/);
  });

  it("answers 400 for a blank code", async () => {
    await setup()
      .refresh("  ")
      .expect(400)
      .expect("Content-Type", /application\/problem\+json/);
  });
});

describe("F03 / US-003 / RN-15 refresh failures keep the stored data", () => {
  it("answers 503 with the stored data time when the ERP is unavailable", async () => {
    const { refresh, refreshCustomer, rows, titles } = setup();
    refreshCustomer.mockResolvedValue({ status: "unavailable" });
    const before = structuredClone({ rows, titles });

    const response = await refresh(customers.own.code)
      .expect(503)
      .expect("Content-Type", /application\/problem\+json/);
    expect(response.body).toMatchObject({
      status: 503,
      title: "Service Unavailable",
      lastUpdatedAt: "2026-11-30T12:00:00.000Z",
    });
    expect(response.body).not.toHaveProperty("availableLimitCents");
    expect({ rows, titles }).toEqual(before);
  });
});

describe("F03 / US-003 lastUpdatedAt on the customer detail", () => {
  it("uses the earlier successful sync run when it is newer than the customer row", async () => {
    const { get } = setup({
      syncedAt: new Date("2026-11-25T10:00:00.000Z"),
      runs: {
        customers: new Date("2026-12-02T12:00:00.000Z"),
        receivables: new Date("2026-12-02T12:01:00.000Z"),
      },
    });

    const response = await get(customers.own.code).expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-12-02T12:00:00.000Z");
  });

  it("uses the customer row when it was refreshed after the last sync", async () => {
    const { get } = setup({
      syncedAt: new Date("2026-12-02T13:30:00.000Z"),
      runs: {
        customers: new Date("2026-12-02T12:00:00.000Z"),
        receivables: new Date("2026-12-02T12:00:00.000Z"),
      },
    });

    const response = await get(customers.own.code).expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-12-02T13:30:00.000Z");
  });

  it("is held back by a receivable sync that is behind", async () => {
    const { get } = setup({
      syncedAt: new Date("2026-11-25T10:00:00.000Z"),
      runs: {
        customers: new Date("2026-12-02T12:00:00.000Z"),
        receivables: new Date("2026-12-01T09:00:00.000Z"),
      },
    });

    const response = await get(customers.own.code).expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-12-01T09:00:00.000Z");
  });

  it("uses the customer row when no sync has succeeded", async () => {
    const { get } = setup({
      syncedAt: new Date("2026-11-25T10:00:00.000Z"),
    });

    const response = await get(customers.own.code).expect(200);
    expect(response.body.lastUpdatedAt).toBe("2026-11-25T10:00:00.000Z");
  });
});
