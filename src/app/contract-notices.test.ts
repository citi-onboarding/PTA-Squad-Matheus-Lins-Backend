import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type {
  ContractNoticeRepository,
  NewNoticeHandling,
  NoticeCandidate,
  RecordHandlingResult,
} from "../modules/contracts/contract-notices.repository.js";
import type { Database } from "../shared/database/create-database.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

/** 2026-12-09 at noon in Recife: today is the calendar date 2026-12-09. */
const NOW = new Date("2026-12-09T15:00:00.000Z");
const DAY_MS = 86_400_000;

const actors = {
  manager: {
    id: 3,
    role: "MANAGER",
    sellerCode: null,
    name: "Fernanda Cavalcanti",
  },
  seller: { id: 1, role: "SELLER", sellerCode: "V01", name: "Patrícia Lins" },
  finance: { id: 4, role: "FINANCE", sellerCode: null, name: "Fábio Nunes" },
  admin: { id: 5, role: "ADMIN", sellerCode: null, name: "Lucas Moura" },
} satisfies Record<
  string,
  { id: number; role: Role; sellerCode: string | null; name: string }
>;
type Actor = keyof typeof actors;

const token = (actor: Actor) => `contract-notices-session-${actor}`;

/** `YYYY-MM-DD` shifted by whole days, without time zones. */
function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** A contract whose notice deadline is `deadline` (end date = deadline + 60 days). */
function contract(
  contractId: number,
  number: string,
  deadline: string,
  overrides: Partial<NoticeCandidate> = {},
): NoticeCandidate {
  return {
    contractId,
    number,
    customerCode: `CLI-${contractId}`,
    customerName: `Cliente ${contractId} Ltda`,
    endDate: shift(deadline, 60),
    noticeDays: 60,
    handledDeadlines: [],
    ...overrides,
  };
}

/**
 * In-memory stand-in for PostgreSQL behind the notice routes: one handling per
 * contract and deadline. The integration test proves the real queries.
 */
class InMemoryNoticeStore implements ContractNoticeRepository {
  readonly contracts: NoticeCandidate[] = [];
  readonly handlings: NewNoticeHandling[] = [];

  listCandidates(): Promise<NoticeCandidate[]> {
    return Promise.resolve(this.contracts.map((c) => this.view(c)));
  }

  findCandidate(contractId: number): Promise<NoticeCandidate | null> {
    const found = this.contracts.find((c) => c.contractId === contractId);
    return Promise.resolve(found ? this.view(found) : null);
  }

  recordHandling(handling: NewNoticeHandling): Promise<RecordHandlingResult> {
    if (
      this.handlings.some(
        (stored) =>
          stored.contractId === handling.contractId &&
          stored.noticeDeadline === handling.noticeDeadline,
      )
    )
      return Promise.resolve({ kind: "already-handled" });
    this.handlings.push(handling);
    const user = Object.values(actors).find(
      ({ id }) => id === handling.handledByUserId,
    );
    return Promise.resolve({
      kind: "recorded",
      handledBy: { id: handling.handledByUserId, name: user?.name ?? "" },
    });
  }

  private view(stored: NoticeCandidate): NoticeCandidate {
    return {
      ...stored,
      handledDeadlines: this.handlings
        .filter(({ contractId }) => contractId === stored.contractId)
        .map(({ noticeDeadline }) => noticeDeadline),
    };
  }
}

function setup(now: Date = NOW) {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, { name, ...claims }] of Object.entries(actors)) {
    sessions.set(
      createHash("sha256")
        .update(token(actor as Actor))
        .digest("hex"),
      {
        id: claims.id,
        lastSeenAt: now,
        revokedAt: null,
        user: {
          name,
          email: `${actor}@notices.test`,
          passwordHash: "unused",
          active: true,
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
  const store = new InMemoryNoticeStore();
  const app = createApp({
    database: {} as Database,
    environment: customerTestEnvironment(),
    authRepository,
    contractNoticeRepository: store,
    now: () => now,
  });
  const as = (actor: Actor) => ({
    list: () =>
      request(app)
        .get("/contract-notices")
        .set("Authorization", `Bearer ${token(actor)}`),
    handle: (contractId: number | string, body?: object) => {
      const call = request(app)
        .post(`/contract-notices/${contractId}/handled`)
        .set("Authorization", `Bearer ${token(actor)}`);
      return body === undefined ? call : call.send(body);
    },
  });
  return { app, store, as };
}

const TODAY = "2026-12-09";
const problemType = /application\/problem\+json/;
const numbers = (body: { items: { number: string }[] }) =>
  body.items.map(({ number }) => number);

describe("F22 / US-022 / RN-08 notice routes are for the manager only", () => {
  it.each([
    ["get", "/contract-notices"],
    ["post", "/contract-notices/1/handled"],
  ] as const)(
    "answers 401 on %s %s without a session",
    async (method, path) => {
      const { app } = setup();
      const response = await request(app)[method](path).expect(401);
      expect(response.headers["content-type"]).toMatch(problemType);
    },
  );

  it.each(["seller", "finance", "admin"] as const)(
    "answers 403 to %s on both routes and stores nothing",
    async (actor) => {
      const { store, as } = setup();
      store.contracts.push(contract(1, "CF-1", shift(TODAY, 20)));

      for (const response of [
        await as(actor).list(),
        await as(actor).handle(1, { note: "x" }),
      ]) {
        expect(response.status).toBe(403);
        expect(response.headers["content-type"]).toMatch(problemType);
        expect(response.body.detail).toBe("Você não tem acesso a esta página");
      }
      expect(store.handlings).toEqual([]);
    },
  );
});

describe("F22 / US-022 / RN-11 the notice queue", () => {
  it("lists a contract whose notice deadline is in 20 days as NOTICE_DUE", async () => {
    const { store, as } = setup();
    store.contracts.push(
      contract(7, "CF-2025-014", "2026-12-29", {
        customerCode: "CLI-MARACATU",
        customerName: "Construtora Maracatu Ltda",
      }),
    );

    const response = await as("manager").list().expect(200);

    expect(response.body).toEqual({
      items: [
        {
          contractId: 7,
          number: "CF-2025-014",
          customerCode: "CLI-MARACATU",
          customerName: "Construtora Maracatu Ltda",
          endDate: "2027-02-27",
          noticeDeadline: "2026-12-29",
          status: "NOTICE_DUE",
        },
      ],
    });
  });

  it("leaves out 31 days and lists 30 and 0 days as NOTICE_DUE", async () => {
    const { store, as } = setup();
    store.contracts.push(
      contract(1, "CF-31", shift(TODAY, 31)),
      contract(2, "CF-30", shift(TODAY, 30)),
      contract(3, "CF-00", TODAY),
    );

    const response = await as("manager").list().expect(200);

    expect(
      response.body.items.map(
        ({ number, status }: { number: string; status: string }) => [
          number,
          status,
        ],
      ),
    ).toEqual([
      ["CF-00", "NOTICE_DUE"],
      ["CF-30", "NOTICE_DUE"],
    ]);
  });

  it("lists a passed deadline before the end date as NOTICE_OVERDUE", async () => {
    const { store, as } = setup();
    store.contracts.push(contract(1, "CF-LATE", shift(TODAY, -1)));

    const response = await as("manager").list().expect(200);

    expect(response.body.items).toMatchObject([
      { number: "CF-LATE", status: "NOTICE_OVERDUE" },
    ]);
  });

  it("leaves out on-time and expired contracts, so the queue can be empty", async () => {
    const { store, as } = setup();
    store.contracts.push(
      contract(1, "CF-ON-TIME", shift(TODAY, 45)),
      contract(2, "CF-EXPIRED", shift(TODAY, -90), {
        endDate: shift(TODAY, -1),
      }),
    );

    const response = await as("manager").list().expect(200);

    expect(response.body).toEqual({ items: [] });
  });

  it("orders by the closest deadline, then by number", async () => {
    const { store, as } = setup();
    store.contracts.push(
      contract(1, "B", "2026-12-20"),
      contract(2, "C", "2026-12-05"),
      contract(3, "A", "2026-12-20"),
    );

    const response = await as("manager").list().expect(200);

    expect(numbers(response.body)).toEqual(["C", "A", "B"]);
  });
});

describe("F22 / US-022 marking a notice as handled", () => {
  it("records the handling with a note and the contract leaves the queue", async () => {
    const { store, as } = setup();
    store.contracts.push(contract(7, "CF-2025-014", "2026-12-29"));

    const response = await as("manager")
      .handle(7, { note: "  Liguei para o cliente  " })
      .expect(201);

    expect(response.body).toEqual({
      handledBy: { id: 3, name: "Fernanda Cavalcanti" },
      handledAt: NOW.toISOString(),
    });
    expect(store.handlings).toEqual([
      {
        contractId: 7,
        noticeDeadline: "2026-12-29",
        handledByUserId: 3,
        handledAt: NOW,
        note: "Liguei para o cliente",
      },
    ]);
    expect((await as("manager").list().expect(200)).body.items).toEqual([]);
  });

  it.each([
    ["no body", undefined],
    ["an empty body", {}],
    ["a blank note", { note: "   " }],
  ])("stores no note for %s", async (_label, body) => {
    const { store, as } = setup();
    store.contracts.push(contract(1, "CF-1", shift(TODAY, 10)));

    await as("manager").handle(1, body).expect(201);

    expect(store.handlings).toMatchObject([{ note: null }]);
  });

  it("answers 409 to a second handling and keeps one", async () => {
    const { store, as } = setup();
    store.contracts.push(contract(1, "CF-1", shift(TODAY, 10)));
    await as("manager").handle(1).expect(201);

    const response = await as("manager").handle(1).expect(409);

    expect(response.headers["content-type"]).toMatch(problemType);
    expect(store.handlings).toHaveLength(1);
  });

  it.each([
    ["on time", contract(1, "CF-ON-TIME", shift(TODAY, 31))],
    [
      "expired",
      contract(1, "CF-EXPIRED", shift(TODAY, -90), {
        endDate: shift(TODAY, -1),
      }),
    ],
  ])(
    "answers 409 to a contract %s and stores nothing",
    async (_label, stored) => {
      const { store, as } = setup();
      store.contracts.push(stored);

      const response = await as("manager").handle(1).expect(409);

      expect(response.headers["content-type"]).toMatch(problemType);
      expect(store.handlings).toEqual([]);
    },
  );

  it("answers 404 to an unknown contract", async () => {
    const { as } = setup();
    const response = await as("manager").handle(999).expect(404);
    expect(response.headers["content-type"]).toMatch(problemType);
    expect(response.body.detail).toBe("The contract was not found.");
  });

  it.each(["abc", "0", "-1", "1.5"])(
    "answers 400 to the contract id %s",
    async (id) => {
      const { as } = setup();
      const response = await as("manager").handle(id).expect(400);
      expect(response.headers["content-type"]).toMatch(problemType);
    },
  );

  it("refuses a note of 501 characters and accepts 500", async () => {
    const { store, as } = setup();
    store.contracts.push(contract(1, "CF-1", shift(TODAY, 10)));

    await as("manager")
      .handle(1, { note: "a".repeat(501) })
      .expect(400);
    expect(store.handlings).toEqual([]);

    await as("manager")
      .handle(1, { note: "a".repeat(500) })
      .expect(201);
    expect(store.handlings).toHaveLength(1);
  });
});

describe("F22 / US-022 a handling covers only its deadline", () => {
  it("brings the notice back when the deadline changes", async () => {
    const { store, as } = setup();
    const stored = contract(1, "CF-1", "2026-12-20");
    store.contracts.push(stored);
    await as("manager").handle(1).expect(201);
    expect((await as("manager").list()).body.items).toEqual([]);

    // The notice period shrinks by a week: the deadline moves to 2026-12-27.
    stored.noticeDays = 53;

    const response = await as("manager").list().expect(200);
    expect(response.body.items).toMatchObject([
      { number: "CF-1", noticeDeadline: "2026-12-27", status: "NOTICE_DUE" },
    ]);
    await as("manager").handle(1).expect(201);
  });

  it("keeps a handled notice out when it becomes overdue on the same deadline", async () => {
    const before = setup();
    before.store.contracts.push(contract(1, "CF-1", "2026-12-12"));
    await before.as("manager").handle(1).expect(201);

    const later = setup(new Date("2026-12-14T15:00:00.000Z"));
    later.store.contracts.push(...before.store.contracts);
    later.store.handlings.push(...before.store.handlings);

    expect((await later.as("manager").list().expect(200)).body.items).toEqual(
      [],
    );
  });
});

describe("F22 / US-022 the handling body is an object", () => {
  it("publishes the body as an object, never as null", () => {
    const schemas = createOpenApiDocument().components?.schemas ?? {};

    expect(schemas.HandleContractNoticeBody).toMatchObject({ type: "object" });
  });
});
