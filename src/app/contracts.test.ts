import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it } from "vitest";

import {
  contractEvaluationTime,
  sampleAnswerKey,
  sampleContract,
  sampleContracts,
  sampleCustomers,
} from "../../tests/support/contract-fixtures.js";
import type { ContractBody } from "../../tests/support/contract-fixtures.js";
import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type {
  ContractRepository,
  CreateContractResult,
  NewContract,
  StoredContract,
} from "../modules/contracts/contracts.repository.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

const NOW = contractEvaluationTime();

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

const token = (actor: Actor) => `contracts-session-${actor}`;

/**
 * In-memory stand-in for PostgreSQL behind the contract routes: a unique
 * number, a known customer, and the customer filter. It returns contracts in
 * insertion order, so the listing order comes from the API. The integration
 * test proves the real queries.
 */
class InMemoryContractStore implements ContractRepository {
  readonly customers = new Map<string, string>([
    ...sampleCustomers.map(({ code, legalName }) => [code, legalName] as const),
    ["CLI-NEW", "Eletro Nova Ltda"],
  ]);
  readonly contracts: (NewContract & { id: number })[] = [];
  private nextId = 1;

  create(contract: NewContract): Promise<CreateContractResult> {
    if (this.contracts.some(({ number }) => number === contract.number))
      return Promise.resolve({ kind: "duplicate-number" });
    if (!this.customers.has(contract.customerCode))
      return Promise.resolve({ kind: "unknown-customer" });
    const stored = { ...contract, id: this.nextId++ };
    this.contracts.push(stored);
    return Promise.resolve({ kind: "created", contract: this.view(stored) });
  }

  findById(id: number): Promise<StoredContract | null> {
    const stored = this.contracts.find((contract) => contract.id === id);
    return Promise.resolve(stored ? this.view(stored) : null);
  }

  list({ customerCode }: { customerCode?: string }): Promise<StoredContract[]> {
    return Promise.resolve(
      this.contracts
        .filter(
          (c) => customerCode === undefined || c.customerCode === customerCode,
        )
        .map((c) => this.view(c)),
    );
  }

  /** Seeds a contract as the manager stored it, bypassing the API. */
  seed(body: ContractBody): number {
    const id = this.nextId++;
    this.contracts.push({
      documentId: null,
      ...body,
      id,
      createdByUserId: actors.manager.id,
      createdAt: NOW,
    });
    return id;
  }

  private view({
    createdByUserId,
    ...contract
  }: NewContract & { id: number }): StoredContract {
    const creator = Object.values(actors).find(
      ({ id }) => id === createdByUserId,
    );
    return {
      ...contract,
      paymentTermDays: [...contract.paymentTermDays],
      customerName: this.customers.get(contract.customerCode) ?? "",
      createdBy: { id: createdByUserId, name: creator?.name ?? "" },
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
          email: `${actor}@contracts.test`,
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
  const store = new InMemoryContractStore();
  const app = createApp({
    database: {} as Database,
    environment: customerTestEnvironment(),
    authRepository,
    contractRepository: store,
    now: () => now,
  });
  const as = (actor: Actor) => ({
    get: (path: string) =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token(actor)}`),
    post: (body: object) =>
      request(app)
        .post("/contracts")
        .set("Authorization", `Bearer ${token(actor)}`)
        .send(body),
  });
  return { app, store, as };
}

/** A valid body: ends 2027-03-31 with 60 days of notice (spec scenario). */
const valid: ContractBody = {
  number: "CF-2027-001",
  customerCode: "CLI-NEW",
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  noticeDays: 60,
  autoRenewal: false,
  paymentTermDays: [30, 60, 90],
  minimumMonthlyVolumeCents: 4_500_000,
  hasAmendment: false,
};

const problemType = /application\/problem\+json/;

describe("F21 / US-021 / RN-08 contract routes are for the manager only", () => {
  it.each([
    ["get", "/contracts"],
    ["get", "/contracts/1"],
    ["post", "/contracts"],
  ] as const)(
    "answers 401 on %s %s without a session",
    async (method, path) => {
      const { app } = setup();
      const response = await request(app)[method](path).send(valid).expect(401);
      expect(response.headers["content-type"]).toMatch(problemType);
    },
  );

  it.each(["seller", "finance", "admin"] as const)(
    "answers 403 to %s on every route and stores nothing",
    async (actor) => {
      const { store, as } = setup();
      const id = store.seed(sampleContract("CF-2025-019"));
      for (const response of [
        await as(actor).get("/contracts"),
        await as(actor).get(`/contracts/${id}`),
        await as(actor).post({ ...valid, number: "CF-REFUSED" }),
      ]) {
        expect(response.status).toBe(403);
        expect(response.headers["content-type"]).toMatch(problemType);
        expect(response.body.detail).toBe("Você não tem acesso a esta página");
        expect(response.body).not.toHaveProperty("items");
        expect(response.body).not.toHaveProperty("number");
      }
      expect(store.contracts.map(({ number }) => number)).toEqual([
        sampleContract("CF-2025-019").number,
      ]);
    },
  );
});

describe("F21 / US-021 / RN-11 the manager stores a confirmed contract", () => {
  it("answers 201 with the notice deadline, state, customer name, and creator", async () => {
    const { store, as } = setup();
    const response = await as("manager")
      .post({ ...valid, number: "  CF-2027-001  " })
      .expect(201);

    expect(response.body).toEqual({
      id: 1,
      number: "CF-2027-001",
      customerCode: "CLI-NEW",
      customerName: "Eletro Nova Ltda",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
      noticeDays: 60,
      noticeDeadline: "2027-01-30",
      status: "ON_TIME",
      autoRenewal: false,
      paymentTermDays: [30, 60, 90],
      minimumMonthlyVolumeCents: 4_500_000,
      hasAmendment: false,
      documentId: null,
      createdBy: { id: 3, name: "Fernanda Cavalcanti" },
      createdAt: NOW.toISOString(),
    });
    expect(store.contracts).toEqual([
      {
        ...valid,
        documentId: null,
        id: 1,
        createdByUserId: actors.manager.id,
        createdAt: NOW,
      },
    ]);
  });

  it("stores a given document id and a null one when it is omitted", async () => {
    const { as } = setup();
    const withDocument = await as("manager")
      .post({ ...valid, documentId: 42 })
      .expect(201);
    expect(withDocument.body.documentId).toBe(42);
    const explicitNull = await as("manager")
      .post({ ...valid, number: "CF-2027-002", documentId: null })
      .expect(201);
    expect(explicitNull.body.documentId).toBeNull();
  });

  it("accepts a contract that starts and ends on the same day", async () => {
    const { as } = setup();
    const response = await as("manager")
      .post({ ...valid, startDate: "2027-03-31", endDate: "2027-03-31" })
      .expect(201);
    expect(response.body.noticeDeadline).toBe("2027-01-30");
  });

  it("answers 400 for an end date before the start date and stores nothing", async () => {
    const { store, as } = setup();
    const response = await as("manager")
      .post({ ...valid, startDate: "2026-01-15", endDate: "2026-01-14" })
      .expect(400);
    expect(response.headers["content-type"]).toMatch(problemType);
    expect(store.contracts).toEqual([]);
  });

  const invalidBodies: [string, Record<string, unknown>][] = [
    ["a negative noticeDays", { noticeDays: -1 }],
    ["a fractional noticeDays", { noticeDays: 1.5 }],
    ["noticeDays above 3650", { noticeDays: 3651 }],
    ["an impossible date", { startDate: "2026-02-30" }],
    ["a date in another format", { endDate: "31/03/2027" }],
    ["a date-time", { endDate: "2027-03-31T00:00:00Z" }],
    ["empty payment terms", { paymentTermDays: [] }],
    ["descending payment terms", { paymentTermDays: [60, 30] }],
    ["repeated payment terms", { paymentTermDays: [30, 30] }],
    ["a zero payment term", { paymentTermDays: [0] }],
    ["a payment term above 365", { paymentTermDays: [366] }],
    [
      "13 payment terms",
      { paymentTermDays: Array.from({ length: 13 }, (_, i) => i + 1) },
    ],
    ["fractional cents", { minimumMonthlyVolumeCents: 1.5 }],
    ["negative cents", { minimumMonthlyVolumeCents: -1 }],
    [
      "cents above the integer range",
      { minimumMonthlyVolumeCents: 2_147_483_648 },
    ],
    ["an empty number", { number: "" }],
    ["a blank number", { number: "   " }],
    ["a number above 50 characters", { number: "C".repeat(51) }],
    ["an empty customer code", { customerCode: "" }],
    ["a customer code above 20 characters", { customerCode: "C".repeat(21) }],
    ["a text boolean", { autoRenewal: "yes" }],
    ["a zero document id", { documentId: 0 }],
    ["a fractional document id", { documentId: 1.5 }],
  ];

  it.each(invalidBodies)(
    "answers 400 for %s and stores nothing",
    async (_, change) => {
      const { store, as } = setup();
      const response = await as("manager")
        .post({ ...valid, ...change })
        .expect(400);
      expect(response.headers["content-type"]).toMatch(problemType);
      expect(store.contracts).toEqual([]);
    },
  );

  it.each(Object.keys(valid))(
    "answers 400 when %s is missing and stores nothing",
    async (field) => {
      const { store, as } = setup();
      const body = Object.fromEntries(
        Object.entries(valid).filter(([key]) => key !== field),
      );
      await as("manager").post(body).expect(400);
      expect(store.contracts).toEqual([]);
    },
  );

  it("answers 404 for an unknown customer and stores nothing", async () => {
    const { store, as } = setup();
    const response = await as("manager")
      .post({ ...valid, customerCode: "CLI-NONE" })
      .expect(404);
    expect(response.headers["content-type"]).toMatch(problemType);
    expect(store.contracts).toEqual([]);
  });

  it("answers 409 for a number that, trimmed, is already stored", async () => {
    const { store, as } = setup();
    await as("manager").post(valid).expect(201);
    const response = await as("manager")
      .post({ ...valid, number: ` ${valid.number} `, noticeDays: 10 })
      .expect(409);
    expect(response.headers["content-type"]).toMatch(problemType);
    expect(store.contracts).toHaveLength(1);
    expect(store.contracts[0]?.noticeDays).toBe(60);
  });
});

describe("F21 / US-021 / RN-11 the manager lists contracts by the closest deadline", () => {
  it("lists the 6 sample contracts with the answer-key states and order", async () => {
    const { store, as } = setup();
    for (const contract of sampleContracts) store.seed(contract);

    const response = await as("manager").get("/contracts").expect(200);

    expect(
      response.body.items.map(
        (item: { number: string; noticeDeadline: string; status: string }) => [
          item.number,
          item.noticeDeadline,
          item.status,
        ],
      ),
    ).toEqual(sampleAnswerKey);
    expect(response.body.items[5]).toMatchObject({
      customerCode: "CLI-SURUBIM",
      customerName: "Comercial Surubim Ltda",
      endDate: "2027-05-15",
      hasAmendment: true,
      minimumMonthlyVolumeCents: 5_500_000,
    });
  });

  it("orders contracts with the same deadline by number", async () => {
    const { store, as } = setup();
    store.seed({ ...valid, number: "CF-B" });
    store.seed({ ...valid, number: "CF-A" });
    const response = await as("manager").get("/contracts").expect(200);
    expect(
      response.body.items.map(({ number }: { number: string }) => number),
    ).toEqual(["CF-A", "CF-B"]);
  });

  it("filters by state", async () => {
    const { store, as } = setup();
    for (const contract of sampleContracts) store.seed(contract);
    const response = await as("manager")
      .get("/contracts?status=NOTICE_DUE")
      .expect(200);
    expect(
      response.body.items.map(({ number }: { number: string }) => number),
    ).toEqual(["CF-2026-002", "CF-2026-005"]);
  });

  it("filters by customer", async () => {
    const { store, as } = setup();
    for (const contract of sampleContracts) store.seed(contract);
    store.seed({ ...valid, number: "CF-2027-009", customerCode: "CLI-SOBRAL" });
    const response = await as("manager")
      .get("/contracts?customerCode=CLI-SOBRAL")
      .expect(200);
    expect(
      response.body.items.map(({ number }: { number: string }) => number),
    ).toEqual(["CF-2026-002", "CF-2027-009"]);
  });

  it("answers 400 for an unknown state filter", async () => {
    const { as } = setup();
    const response = await as("manager")
      .get("/contracts?status=LATE")
      .expect(400);
    expect(response.headers["content-type"]).toMatch(problemType);
  });

  it("answers 200 with an empty list when no contract matches", async () => {
    const { store, as } = setup();
    expect((await as("manager").get("/contracts").expect(200)).body).toEqual({
      items: [],
    });
    store.seed(sampleContract("CF-2025-019"));
    expect(
      (await as("manager").get("/contracts?status=ON_TIME").expect(200)).body,
    ).toEqual({ items: [] });
  });

  it("reads today from the Recife calendar", async () => {
    // 2026-12-04T01:30Z is 2026-12-03 22:30 in Recife.
    const { store, as } = setup(new Date("2026-12-04T01:30:00.000Z"));
    store.seed({
      ...valid,
      startDate: "2026-01-01",
      endDate: "2026-12-03",
      noticeDays: 30,
    });
    const response = await as("manager").get("/contracts").expect(200);
    expect(response.body.items[0].status).toBe("NOTICE_OVERDUE");
  });
});

describe("F21 / US-021 the manager reads one contract", () => {
  it("answers 200 with the contract, its deadline, and its state", async () => {
    const { store, as } = setup();
    store.seed(sampleContract("CF-2025-019"));
    const id = store.seed(sampleContract("CF-2026-002"));
    const response = await as("manager").get(`/contracts/${id}`).expect(200);
    expect(response.body).toEqual({
      id,
      number: "CF-2026-002",
      customerCode: "CLI-SOBRAL",
      customerName: "Construções Sobral S.A.",
      startDate: "2026-01-15",
      endDate: "2027-01-14",
      noticeDays: 30,
      noticeDeadline: "2026-12-15",
      status: "NOTICE_DUE",
      autoRenewal: false,
      paymentTermDays: [30, 60],
      minimumMonthlyVolumeCents: 6_000_000,
      hasAmendment: false,
      documentId: null,
      createdBy: { id: 3, name: "Fernanda Cavalcanti" },
      createdAt: NOW.toISOString(),
    });
  });

  it("answers 404 for an unknown id", async () => {
    const { as } = setup();
    const response = await as("manager").get("/contracts/99").expect(404);
    expect(response.headers["content-type"]).toMatch(problemType);
  });

  it.each(["abc", "0", "-1", "1.5"])(
    "answers 400 for the id %s",
    async (id) => {
      const { as } = setup();
      await as("manager").get(`/contracts/${id}`).expect(400);
    },
  );
});
