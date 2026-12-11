import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type {
  OrderHistoryEntry,
  OrderListQuery,
  OrderOwnership,
  OrderSummary,
  OrderTrackingRepository,
} from "../modules/orders/order-tracking.repository.js";
import type {
  CustomerForOrder,
  OrderEditSnapshot,
  OrderRepository,
  OrderView,
} from "../modules/orders/orders.repository.js";
import type {
  OrderSource,
  OrderStatus,
  Role,
} from "../shared/database/generated/enums.js";
import type { Database } from "../shared/database/create-database.js";
import { createApp } from "./create-app.js";

const NOW = new Date("2026-12-03T15:00:00.000Z");

const actors = {
  patricia: { id: 1, role: "SELLER", sellerCode: "V01", name: "Patrícia Lins" },
  rafael: { id: 2, role: "SELLER", sellerCode: "V02", name: "Rafael Souza" },
  manager: { id: 3, role: "MANAGER", sellerCode: null, name: "Marina Costa" },
  finance: { id: 4, role: "FINANCE", sellerCode: null, name: "Fábio Nunes" },
  admin: { id: 5, role: "ADMIN", sellerCode: null, name: "Lucas Moura" },
  newSeller: { id: 6, role: "SELLER", sellerCode: "V03", name: "Nina Alves" },
} satisfies Record<
  string,
  { id: number; role: Role; sellerCode: string | null; name: string }
>;
type Actor = keyof typeof actors;
const nameOf = (id: number) =>
  Object.values(actors).find((actor) => actor.id === id)?.name ?? "Unknown";

const token = (actor: Actor) => `tracking-session-${actor}`;

interface FakeCustomer extends CustomerForOrder {
  legalName: string;
}

const customers: FakeCustomer[] = [
  {
    code: "C-100",
    legalName: "Eletro Recife Ltda",
    status: "ACTIVE",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
  },
  {
    code: "C-200",
    legalName: "Construtora Boa Vista SA",
    status: "ACTIVE",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
  },
  {
    code: "C-300",
    legalName: "Materiais Olinda ME",
    status: "ACTIVE",
    sellerCode: "V02",
    creditLimitCents: 1_000_000,
  },
];

interface FakeOrder {
  id: number;
  customerCode: string;
  sellerUserId: number;
  status: OrderStatus;
  source: OrderSource;
  totalCents: number;
  erpOrderNumber: number | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeHistory {
  orderId: number;
  id: number;
  from: OrderStatus | null;
  to: OrderStatus;
  at: Date;
  userId: number | null;
  note: string | null;
}

/**
 * In-memory stand-in for PostgreSQL behind the order reads. Listing semantics
 * mirror the documented repository contract; the integration test proves the
 * real query.
 */
class InMemoryTrackingStore
  implements OrderRepository, OrderTrackingRepository
{
  readonly customers = new Map(customers.map((c) => [c.code, { ...c }]));
  readonly orders = new Map<number, FakeOrder>();
  readonly history: FakeHistory[] = [];
  /** Order queries the listing received, to check the scope the API asked for. */
  readonly listQueries: OrderListQuery[] = [];
  private nextId = 1;
  private nextHistoryId = 1;

  seed(input: {
    customerCode: string;
    by: Actor;
    createdAt: string;
    status?: OrderStatus;
    totalCents?: number;
    erpOrderNumber?: number | null;
    source?: OrderSource;
  }): number {
    const id = this.nextId++;
    const createdAt = new Date(input.createdAt);
    this.orders.set(id, {
      id,
      customerCode: input.customerCode,
      sellerUserId: actors[input.by].id,
      status: input.status ?? "DRAFT",
      source: input.source ?? "PORTAL",
      totalCents: input.totalCents ?? 0,
      erpOrderNumber: input.erpOrderNumber ?? null,
      createdAt,
      updatedAt: createdAt,
    });
    this.addHistory(id, null, "DRAFT", actors[input.by].id, createdAt);
    return id;
  }

  addHistory(
    orderId: number,
    from: OrderStatus | null,
    to: OrderStatus,
    userId: number | null,
    at: Date,
    note: string | null = null,
  ) {
    this.history.push({
      orderId,
      id: this.nextHistoryId++,
      from,
      to,
      at,
      userId,
      note,
    });
  }

  // OrderTrackingRepository

  listSellers(): Promise<{ id: number; name: string }[]> {
    const creators = new Set(
      [...this.orders.values()].map((o) => o.sellerUserId),
    );
    return Promise.resolve(
      [...creators]
        .map((id) => ({ id, name: nameOf(id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }

  listOrders(query: OrderListQuery): Promise<OrderSummary[]> {
    this.listQueries.push(query);
    const q = query.q?.toLowerCase();
    const rows = [...this.orders.values()]
      .filter((order) => {
        const customer = this.customers.get(order.customerCode);
        if (!customer) return false;
        const visible =
          query.all === true ||
          order.sellerUserId === query.createdBy ||
          (query.portfolio !== null && customer.sellerCode === query.portfolio);
        if (!visible) return false;
        if (
          query.sellerUserId !== undefined &&
          order.sellerUserId !== query.sellerUserId
        )
          return false;
        if (query.status && order.status !== query.status) return false;
        if (query.customerCode && order.customerCode !== query.customerCode)
          return false;
        if (
          q &&
          !customer.legalName.toLowerCase().includes(q) &&
          !customer.code.toLowerCase().includes(q)
        )
          return false;
        return true;
      })
      .sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
      );
    return Promise.resolve(
      rows.map((order) => ({
        id: order.id,
        customerCode: order.customerCode,
        customerName: this.customers.get(order.customerCode)?.legalName ?? "",
        createdAt: order.createdAt,
        totalCents: order.totalCents,
        status: order.status,
        erpOrderNumber: order.erpOrderNumber,
        source: order.source,
        createdBy: {
          id: order.sellerUserId,
          name: nameOf(order.sellerUserId),
        },
      })),
    );
  }

  findOwnership(orderId: number): Promise<OrderOwnership | null> {
    const order = this.orders.get(orderId);
    const customer = order && this.customers.get(order.customerCode);
    return Promise.resolve(
      order && customer
        ? {
            sellerUserId: order.sellerUserId,
            customerSellerCode: customer.sellerCode,
          }
        : null,
    );
  }

  readHistory(orderId: number): Promise<OrderHistoryEntry[]> {
    return Promise.resolve(
      this.history
        .filter((entry) => entry.orderId === orderId)
        .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id)
        .map((entry) => ({
          from: entry.from,
          to: entry.to,
          at: entry.at,
          user:
            entry.userId === null
              ? null
              : { id: entry.userId, name: nameOf(entry.userId) },
          note: entry.note,
        })),
    );
  }

  // OrderRepository (the order detail and the item-edit guard)

  findCustomer(code: string) {
    return Promise.resolve(this.customers.get(code) ?? null);
  }

  createDraft(): Promise<{ orderId: number; created: boolean }> {
    return Promise.reject(new Error("Drafts are not created in F09 tests"));
  }

  readOrder(orderId: number): Promise<OrderView | null> {
    const order = this.orders.get(orderId);
    const customer = order && this.customers.get(order.customerCode);
    if (!order || !customer) return Promise.resolve(null);
    const { legalName, ...customerFields } = customer;
    return Promise.resolve({
      order: {
        id: order.id,
        customerCode: order.customerCode,
        sellerUserId: order.sellerUserId,
        status: order.status,
        totalCents: order.totalCents,
        updatedAt: order.updatedAt,
      },
      customer: customerFields,
      lines: [
        {
          productCode: "P001",
          description: "Cabo flexível 2,5 mm",
          unit: "RL",
          quantity: 3,
          unitPriceCents: 12_345,
          subtotalCents: 37_035,
          documentId: null,
        },
      ],
      unpaidReceivables: [],
      tracking: {
        customerName: legalName,
        source: order.source,
        erpOrderNumber: order.erpOrderNumber,
        createdAt: order.createdAt,
        createdBy: {
          id: order.sellerUserId,
          name: nameOf(order.sellerUserId),
        },
        forwardJustification: null,
        refusalReason: null,
      },
    });
  }

  /** The F19 confirmation is covered by its PostgreSQL test. */
  draftForDocument<T>(): Promise<T> {
    return Promise.reject(new Error("Not used by these tests"));
  }

  async editOrder<T>(
    orderId: number,
    edit: (snapshot: OrderEditSnapshot) => Promise<T>,
  ): Promise<T | null> {
    const view = await this.readOrder(orderId);
    if (!view) return null;
    return edit({
      order: view.order,
      customer: view.customer,
      lines: [],
      findProduct: () => Promise.resolve(null),
      saveLine: () => Promise.reject(new Error("must not change the order")),
      deleteLine: () => Promise.reject(new Error("must not change the order")),
      finish: () => Promise.reject(new Error("must not change the order")),
      cancel: () => Promise.reject(new Error("must not change the order")),
    });
  }
}

function setup() {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, { name, ...claims }] of Object.entries(actors)) {
    const hash = createHash("sha256")
      .update(token(actor as Actor))
      .digest("hex");
    sessions.set(hash, {
      id: claims.id,
      lastSeenAt: NOW,
      revokedAt: null,
      user: {
        name,
        email: `${actor}@tracking.test`,
        passwordHash: "unused",
        active: true,
        ...claims,
      },
    });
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
  const store = new InMemoryTrackingStore();
  const app = createApp({
    database: {} as Database,
    environment: customerTestEnvironment(),
    authRepository,
    orderRepository: store,
    orderTrackingRepository: store,
    now: () => NOW,
  });
  const as = (actor: Actor) => ({
    get: (path: string) =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token(actor)}`),
    post: (path: string, body: object) =>
      request(app)
        .post(path)
        .set("Authorization", `Bearer ${token(actor)}`)
        .send(body),
  });
  return { app, store, as };
}

/** The four orders of the listing scenario (spec: "Seller lists own and portfolio orders newest first"). */
function seedListing(store: InMemoryTrackingStore) {
  return {
    own: store.seed({
      customerCode: "C-100",
      by: "patricia",
      createdAt: "2026-12-01T13:00:00Z",
      status: "SENT_TO_ERP",
      totalCents: 150_000,
      erpOrderNumber: 98_123,
    }),
    byManager: store.seed({
      customerCode: "C-200",
      by: "manager",
      createdAt: "2026-12-02T13:00:00Z",
      status: "CREDIT_BLOCKED",
      totalCents: 2_500_000,
    }),
    ownMovedAway: store.seed({
      customerCode: "C-300",
      by: "patricia",
      createdAt: "2026-11-30T13:00:00Z",
      totalCents: 9_900,
    }),
    foreign: store.seed({
      customerCode: "C-300",
      by: "rafael",
      createdAt: "2026-12-03T10:00:00Z",
      status: "SUBMIT_ERROR",
    }),
  };
}

const ids = (body: { items: { id: number }[] }) =>
  body.items.map((order) => order.id);

describe("F09 / US-009 / RN-08 order listing scope", () => {
  it("lists a seller's own and portfolio orders newest first with every field", async () => {
    const { as, store } = setup();
    const seeded = seedListing(store);

    const response = await as("patricia").get("/orders").expect(200);

    expect(ids(response.body)).toEqual([
      seeded.byManager,
      seeded.own,
      seeded.ownMovedAway,
    ]);
    expect(response.body.items[1]).toEqual({
      id: seeded.own,
      customerCode: "C-100",
      customerName: "Eletro Recife Ltda",
      createdAt: "2026-12-01T13:00:00.000Z",
      totalCents: 150_000,
      status: "SENT_TO_ERP",
      erpOrderNumber: 98_123,
      source: "PORTAL",
      createdBy: { id: 1, name: "Patrícia Lins" },
    });
  });

  it("shows the manager as creator of a portfolio order she created", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    const response = await as("patricia").get("/orders").expect(200);

    expect(
      response.body.items.find(
        (order: { id: number }) => order.id === byManager,
      ),
    ).toMatchObject({
      createdBy: { id: 3, name: "Marina Costa" },
      erpOrderNumber: null,
    });
  });

  it("asks the store for the seller's creations and portfolio", async () => {
    const { as, store } = setup();

    await as("patricia").get("/orders").expect(200);

    expect(store.listQueries).toEqual([{ createdBy: 1, portfolio: "V01" }]);
  });

  // Task #36 (F10, US-010, PRD §4.2): the manager and finance see the team.
  it.each(["manager", "finance"] as const)(
    "lists every seller's order, newest first, for %s",
    async (actor) => {
      const { as, store } = setup();
      const seeded = seedListing(store);

      const response = await as(actor).get("/orders").expect(200);

      expect(ids(response.body)).toEqual([
        seeded.foreign,
        seeded.byManager,
        seeded.own,
        seeded.ownMovedAway,
      ]);
      expect(store.listQueries).toEqual([{ all: true }]);
    },
  );

  it.each(["admin"] as const)("answers 403 to %s", async (actor) => {
    const { as, store } = setup();
    seedListing(store);

    const response = await as(actor).get("/orders").expect(403);

    expect(response.headers["content-type"]).toMatch(
      /application\/problem\+json/,
    );
    expect(store.listQueries).toEqual([]);
  });

  it("answers 200 with an empty list when the seller has no orders to see", async () => {
    const { as, store } = setup();
    seedListing(store);

    const response = await as("newSeller").get("/orders").expect(200);

    expect(response.body).toEqual({ items: [] });
  });

  it("answers 401 without a session", async () => {
    const { app } = setup();

    await request(app).get("/orders").expect(401);
  });
});

describe("F09 / US-009 order listing filters", () => {
  it("filters by a lowercase fragment of the customer name", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);

    const response = await as("patricia")
      .get("/orders?q=%20eletro%20")
      .expect(200);

    expect(ids(response.body)).toEqual([own]);
    expect(store.listQueries.at(-1)).toMatchObject({ q: "eletro" });
  });

  it("filters by part of the customer code", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    const response = await as("patricia").get("/orders?q=c-2").expect(200);

    expect(ids(response.body)).toEqual([byManager]);
  });

  it("filters by status", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    const response = await as("patricia")
      .get("/orders?status=CREDIT_BLOCKED")
      .expect(200);

    expect(ids(response.body)).toEqual([byManager]);
  });

  it("filters by customer code", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);

    const response = await as("patricia")
      .get("/orders?customerCode=C-100")
      .expect(200);

    expect(ids(response.body)).toEqual([own]);
  });

  it("answers an empty list for a customer outside the seller's view", async () => {
    const { as, store } = setup();
    seedListing(store);

    const response = await as("newSeller")
      .get("/orders?customerCode=C-300")
      .expect(200);

    expect(response.body).toEqual({ items: [] });
  });

  it.each([
    ["an unknown status", "status=EXPIRED"],
    ["an empty q after trimming", "q=%20%20"],
    ["a q longer than 100 characters", `q=${"a".repeat(101)}`],
  ])("answers 400 for %s", async (_case, query) => {
    const { as, store } = setup();

    const response = await as("patricia").get(`/orders?${query}`).expect(400);

    expect(response.headers["content-type"]).toMatch(
      /application\/problem\+json/,
    );
    expect(store.listQueries).toEqual([]);
  });
});

describe("F09 / US-009 / RN-08 order detail by portfolio", () => {
  it("lets Patrícia read a portfolio order the manager created, without editing", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    const response = await as("patricia")
      .get(`/orders/${String(byManager)}`)
      .expect(200);

    expect(response.body).toMatchObject({
      id: byManager,
      customerCode: "C-200",
      customerName: "Construtora Boa Vista SA",
      status: "CREDIT_BLOCKED",
      source: "PORTAL",
      erpOrderNumber: null,
      createdAt: "2026-12-02T13:00:00.000Z",
      createdBy: { id: 3, name: "Marina Costa" },
      canEdit: false,
      items: [
        {
          productCode: "P001",
          description: "Cabo flexível 2,5 mm",
          unit: "RL",
          quantity: 3,
        },
      ],
    });
  });

  it("lets a seller read their own order with editing allowed", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);

    const response = await as("patricia")
      .get(`/orders/${String(own)}`)
      .expect(200);

    expect(response.body).toMatchObject({
      customerName: "Eletro Recife Ltda",
      erpOrderNumber: 98_123,
      createdBy: { id: 1, name: "Patrícia Lins" },
      canEdit: true,
    });
  });

  it("keeps a seller reading their own order whose customer left, without editing", async () => {
    const { as, store } = setup();
    const { ownMovedAway } = seedListing(store);

    const response = await as("patricia")
      .get(`/orders/${String(ownMovedAway)}`)
      .expect(200);

    expect(response.body).toMatchObject({ canEdit: false });
  });

  it("lets a manager read another seller's order with editing allowed", async () => {
    const { as, store } = setup();
    const { foreign } = seedListing(store);

    const response = await as("manager")
      .get(`/orders/${String(foreign)}`)
      .expect(200);

    expect(response.body).toMatchObject({
      createdBy: { id: 2, name: "Rafael Souza" },
      canEdit: true,
    });
  });

  it("lets finance read any order without editing", async () => {
    const { as, store } = setup();
    const { foreign } = seedListing(store);

    const response = await as("finance")
      .get(`/orders/${String(foreign)}`)
      .expect(200);

    expect(response.body).toMatchObject({ canEdit: false });
  });

  it("answers 403 to a seller on an order they did not create outside their portfolio", async () => {
    const { as, store } = setup();
    const { foreign } = seedListing(store);

    await as("patricia")
      .get(`/orders/${String(foreign)}`)
      .expect(403);
  });

  it("keeps a portfolio order read-only: Patrícia cannot change the manager's order", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    await as("patricia")
      .post(`/orders/${String(byManager)}/items`, {
        productCode: "P001",
        quantity: 1,
      })
      .expect(403);
  });
});

describe("F09 / US-009 / RN-12 order status history", () => {
  it("returns every change oldest first with from, to, time, user, and note", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);
    store.addHistory(
      own,
      "DRAFT",
      "SUBMITTING",
      1,
      new Date("2026-12-01T14:00:00Z"),
    );
    store.addHistory(
      own,
      "SUBMITTING",
      "SUBMIT_ERROR",
      1,
      new Date("2026-12-01T14:00:00Z"),
      "ERP did not answer.",
    );

    const response = await as("patricia")
      .get(`/orders/${String(own)}/history`)
      .expect(200);

    expect(response.body).toEqual({
      items: [
        {
          from: null,
          to: "DRAFT",
          at: "2026-12-01T13:00:00.000Z",
          user: { id: 1, name: "Patrícia Lins" },
          note: null,
        },
        {
          from: "DRAFT",
          to: "SUBMITTING",
          at: "2026-12-01T14:00:00.000Z",
          user: { id: 1, name: "Patrícia Lins" },
          note: null,
        },
        {
          from: "SUBMITTING",
          to: "SUBMIT_ERROR",
          at: "2026-12-01T14:00:00.000Z",
          user: { id: 1, name: "Patrícia Lins" },
          note: "ERP did not answer.",
        },
      ],
    });
  });

  it("returns a null user for a change with no user recorded", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);
    store.addHistory(
      own,
      "DRAFT",
      "SUBMIT_ERROR",
      null,
      new Date("2026-12-01T15:00:00Z"),
    );

    const response = await as("patricia")
      .get(`/orders/${String(own)}/history`)
      .expect(200);

    expect(response.body.items.at(-1)).toMatchObject({ user: null });
  });

  it("names the manager on the creation entry of a portfolio order", async () => {
    const { as, store } = setup();
    const { byManager } = seedListing(store);

    const response = await as("patricia")
      .get(`/orders/${String(byManager)}/history`)
      .expect(200);

    expect(response.body.items[0]).toMatchObject({
      from: null,
      to: "DRAFT",
      user: { id: 3, name: "Marina Costa" },
    });
  });

  it("answers 403 to a seller outside both creation and portfolio", async () => {
    const { as, store } = setup();
    const { foreign } = seedListing(store);

    await as("patricia")
      .get(`/orders/${String(foreign)}/history`)
      .expect(403);
  });

  it("answers 404 for an unknown order and 401 without a session", async () => {
    const { app, as } = setup();

    await as("patricia").get("/orders/999/history").expect(404);
    await request(app).get("/orders/1/history").expect(401);
  });
});

// Task #36 (F10, US-010): the seller filter, the sellers list, and finance
// reading orders without acting on them.
describe("Task #36 the team listing filters and sellers", () => {
  it("passes sellerUserId with the other filters for the manager", async () => {
    const { as, store } = setup();

    await as("manager")
      .get("/orders?sellerUserId=1&customerCode=C-300&status=DRAFT")
      .expect(200);

    expect(store.listQueries).toEqual([
      { all: true, sellerUserId: 1, customerCode: "C-300", status: "DRAFT" },
    ]);
  });

  it("ignores sellerUserId for a seller", async () => {
    const { as, store } = setup();

    await as("patricia").get("/orders?sellerUserId=2").expect(200);

    expect(store.listQueries).toEqual([{ createdBy: 1, portfolio: "V01" }]);
  });

  it.each(["abc", "0", "-3", "1.5"])(
    "answers 400 for sellerUserId=%s",
    async (value) => {
      const { as, store } = setup();

      await as("manager").get(`/orders?sellerUserId=${value}`).expect(400);

      expect(store.listQueries).toEqual([]);
    },
  );

  it.each(["manager", "finance"] as const)(
    "lists the sellers that have orders to %s",
    async (actor) => {
      const { as, store } = setup();
      seedListing(store);

      const response = await as(actor).get("/orders/sellers").expect(200);

      expect(response.body).toEqual({
        items: [
          { id: 3, name: "Marina Costa" },
          { id: 1, name: "Patrícia Lins" },
          { id: 2, name: "Rafael Souza" },
        ],
      });
    },
  );

  it.each(["patricia", "admin"] as const)(
    "answers 403 to %s on the sellers list",
    async (actor) => {
      const { as } = setup();

      await as(actor).get("/orders/sellers").expect(403);
    },
  );

  // Already allowed by order-access.ts (canReadOrder); kept as a guard.
  it("lets finance read an order's history", async () => {
    const { as, store } = setup();
    const { own } = seedListing(store);

    const response = await as("finance")
      .get(`/orders/${String(own)}/history`)
      .expect(200);

    expect(response.body.items.length).toBeGreaterThan(0);
  });
});
