import { createHash } from "node:crypto";

import request from "supertest";
import { describe, expect, it } from "vitest";

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import type {
  AuthRepository,
  StoredSession,
} from "../modules/auth/auth.repository.js";
import type { DraftLine } from "../modules/orders/order-draft.rules.js";
import type {
  CustomerForOrder,
  OrderEditSnapshot,
  OrderHeader,
  OrderRepository,
  ProductForOrder,
} from "../modules/orders/orders.repository.js";
import type { CreditReceivable } from "../shared/customer-credit.js";
import type { OrderStatus, Role } from "../shared/database/generated/enums.js";
import type { Database } from "../shared/database/create-database.js";
import { createApp } from "./create-app.js";

const NOW = new Date("2026-11-30T15:00:00.000Z");

const actors = {
  seller: { id: 1, role: "SELLER", sellerCode: "V01" },
  otherSeller: { id: 2, role: "SELLER", sellerCode: "V02" },
  manager: { id: 3, role: "MANAGER", sellerCode: null },
  finance: { id: 4, role: "FINANCE", sellerCode: null },
  admin: { id: 5, role: "ADMIN", sellerCode: null },
} satisfies Record<
  string,
  { id: number; role: Role; sellerCode: string | null }
>;
type Actor = keyof typeof actors;

const token = (actor: Actor) => `order-session-${actor}`;

/** Limit R$ 10.000,00 with R$ 7.500,00 unpaid leaves 250000 available. */
const baseCustomers: CustomerForOrder[] = [
  {
    code: "C-OWN",
    status: "ACTIVE",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
  },
  {
    code: "C-OTHER",
    status: "ACTIVE",
    sellerCode: "V02",
    creditLimitCents: 1_000_000,
  },
  {
    code: "C-BLOCKED",
    status: "BLOCKED",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
  },
  {
    code: "C-INACTIVE",
    status: "INACTIVE",
    sellerCode: "V01",
    creditLimitCents: 1_000_000,
  },
];

const unpaidOfOwn: CreditReceivable[] = [
  {
    number: 1,
    installment: "1/2",
    amountCents: 500_000,
    dueAt: new Date("2026-12-20T03:00:00Z"),
    status: "OPEN",
  },
  {
    number: 2,
    installment: "2/2",
    amountCents: 250_000,
    dueAt: new Date("2026-11-20T03:00:00Z"),
    status: "OVERDUE",
  },
];

function product(
  code: string,
  listPriceCents: number,
  active = true,
): ProductForOrder {
  return {
    code,
    description: `Product ${code}`,
    unit: "UN",
    listPriceCents,
    active,
  };
}

const baseProducts: ProductForOrder[] = [
  product("P001", 12_345),
  product("P002", 100_000),
  product("P-OFF", 5_000, false),
  product("P-BIG", 214_771),
  ...Array.from({ length: 51 }, (_, index) =>
    product(`L${String(index).padStart(3, "0")}`, 100),
  ),
];

interface FakeOrder extends OrderHeader {
  lines: Map<string, DraftLine>;
}

interface HistoryEntry {
  orderId: number;
  from: OrderStatus | null;
  to: OrderStatus;
  userId: number;
  at: Date;
}

/** In-memory stand-in for PostgreSQL behind the order routes. */
class InMemoryOrderRepository implements OrderRepository {
  readonly customers = new Map(baseCustomers.map((c) => [c.code, { ...c }]));
  readonly products = new Map(baseProducts.map((p) => [p.code, { ...p }]));
  readonly orders = new Map<number, FakeOrder>();
  readonly history: HistoryEntry[] = [];
  private nextId = 1;
  /** Makes reads return a status outside the order contract. */
  breakContract = false;

  seedOrder(input: {
    customerCode: string;
    sellerUserId: number;
    status?: OrderStatus;
    lines?: DraftLine[];
  }): number {
    const id = this.nextId++;
    const lines = new Map((input.lines ?? []).map((l) => [l.productCode, l]));
    this.orders.set(id, {
      id,
      customerCode: input.customerCode,
      sellerUserId: input.sellerUserId,
      status: input.status ?? "DRAFT",
      totalCents: [...lines.values()].reduce(
        (sum, l) => sum + l.quantity * l.unitPriceCents,
        0,
      ),
      updatedAt: new Date("2026-11-29T12:00:00Z"),
      lines,
    });
    return id;
  }

  findCustomer(code: string) {
    return Promise.resolve(this.customers.get(code) ?? null);
  }

  createDraft({
    customerCode,
    userId,
    at,
  }: {
    customerCode: string;
    userId: number;
    at: Date;
  }) {
    const existing = [...this.orders.values()].find(
      (o) =>
        o.customerCode === customerCode &&
        o.sellerUserId === userId &&
        (o.status === "DRAFT" || o.status === "CREDIT_BLOCKED"),
    );
    if (existing)
      return Promise.resolve({ orderId: existing.id, created: false });
    const orderId = this.seedOrder({ customerCode, sellerUserId: userId });
    const order = this.orders.get(orderId);
    if (order) order.updatedAt = at;
    this.history.push({ orderId, from: null, to: "DRAFT", userId, at });
    return Promise.resolve({ orderId, created: true });
  }

  readOrder(orderId: number) {
    const order = this.orders.get(orderId);
    const customer = order && this.customers.get(order.customerCode);
    if (!order || !customer) return Promise.resolve(null);
    const { lines, ...header } = order;
    return Promise.resolve({
      order: { ...header },
      customer: { ...customer },
      lines: [...lines.values()].map((l) => {
        const p = this.products.get(l.productCode);
        return {
          ...l,
          description: p?.description ?? "",
          unit: p?.unit ?? "",
          subtotalCents: l.quantity * l.unitPriceCents,
          documentId: null,
        };
      }),
      unpaidReceivables: customer.code === "C-OWN" ? unpaidOfOwn : [],
      tracking: {
        customerName: `Customer ${customer.code}`,
        source: "PORTAL" as const,
        erpOrderNumber: null,
        createdAt: header.updatedAt,
        createdBy: { id: header.sellerUserId, name: "Order seller" },
        forwardJustification: null,
        refusalReason: null,
      },
    }).then((view) =>
      this.breakContract
        ? {
            ...view,
            order: { ...view.order, status: "UNKNOWN" as OrderStatus },
          }
        : view,
    );
  }

  /** The F19 confirmation is covered by its PostgreSQL test. */
  draftForDocument<T>(): Promise<T> {
    return Promise.reject(new Error("Not used by these tests"));
  }

  async editOrder<T>(
    orderId: number,
    edit: (snapshot: OrderEditSnapshot) => Promise<T>,
  ) {
    const order = this.orders.get(orderId);
    const customer = order && this.customers.get(order.customerCode);
    if (!order || !customer) return null;
    const { lines, ...header } = order;
    return edit({
      order: { ...header },
      customer: { ...customer },
      lines: [...lines.values()].map((l) => ({ ...l })),
      findProduct: (code) => Promise.resolve(this.products.get(code) ?? null),
      saveLine: (line) => {
        order.lines.set(line.productCode, { ...line });
        return Promise.resolve();
      },
      deleteLine: (code) => {
        order.lines.delete(code);
        return Promise.resolve();
      },
      finish: ({ userId, at, reopen }) => {
        order.totalCents = [...order.lines.values()].reduce(
          (sum, l) => sum + l.quantity * l.unitPriceCents,
          0,
        );
        order.updatedAt = at;
        if (reopen && order.status === "CREDIT_BLOCKED") {
          order.status = "DRAFT";
          this.history.push({
            orderId,
            from: "CREDIT_BLOCKED",
            to: "DRAFT",
            userId,
            at,
          });
        }
        return Promise.resolve();
      },
      // Task #38: cancelling is covered by its PostgreSQL test.
      cancel: () => Promise.reject(new Error("Not used by these tests")),
    });
  }
}

function setup() {
  const sessions = new Map<string, StoredSession>();
  for (const [actor, claims] of Object.entries(actors)) {
    const hash = createHash("sha256")
      .update(token(actor as Actor))
      .digest("hex");
    sessions.set(hash, {
      id: claims.id,
      lastSeenAt: NOW,
      revokedAt: null,
      user: {
        name: `Order ${actor}`,
        email: `${actor}@orders.test`,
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
  const repository = new InMemoryOrderRepository();
  const app = createApp({
    database: {} as Database,
    environment: customerTestEnvironment(),
    authRepository,
    orderRepository: repository,
    now: () => NOW,
  });
  const as = (actor: Actor) => ({
    post: (path: string, body: object) =>
      request(app)
        .post(path)
        .set("Authorization", `Bearer ${token(actor)}`)
        .send(body),
    patch: (path: string, body: object) =>
      request(app)
        .patch(path)
        .set("Authorization", `Bearer ${token(actor)}`)
        .send(body),
    delete: (path: string) =>
      request(app)
        .delete(path)
        .set("Authorization", `Bearer ${token(actor)}`),
    get: (path: string) =>
      request(app)
        .get(path)
        .set("Authorization", `Bearer ${token(actor)}`),
  });
  return { app, repository, as };
}

const items = (orderId: number) => `/orders/${String(orderId)}/items`;
const item = (orderId: number, code: string) => `${items(orderId)}/${code}`;

describe("F05 / US-005 / RN-02 / RN-08 create a draft", () => {
  it("creates a DRAFT for an ACTIVE customer of the seller's portfolio with one history entry", async () => {
    const { as, repository } = setup();

    const response = await as("seller")
      .post("/orders", { customerCode: "C-OWN" })
      .expect(201);

    expect(response.body).toMatchObject({
      customerCode: "C-OWN",
      status: "DRAFT",
      items: [],
      totalCents: 0,
      availableLimitCents: 250_000,
      excessCents: 0,
    });
    expect(repository.history).toEqual([
      {
        orderId: response.body.id,
        from: null,
        to: "DRAFT",
        userId: 1,
        at: NOW,
      },
    ]);
  });

  it("answers 200 with the open draft and creates no new order", async () => {
    const { as, repository } = setup();
    const existing = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });

    const response = await as("seller")
      .post("/orders", { customerCode: "C-OWN" })
      .expect(200);

    expect(response.body.id).toBe(existing);
    expect(repository.orders.size).toBe(1);
  });

  it("lets a manager create a draft for another seller's customer", async () => {
    const { as } = setup();

    await as("manager")
      .post("/orders", { customerCode: "C-OTHER" })
      .expect(201);
  });

  it.each(["C-BLOCKED", "C-INACTIVE"])(
    "answers 422 for customer %s",
    async (customerCode) => {
      const { as } = setup();

      const response = await as("seller")
        .post("/orders", { customerCode })
        .expect(422);

      expect(response.body).toMatchObject({ status: 422 });
    },
  );

  it("answers 404 for an unknown customer", async () => {
    const { as } = setup();

    await as("seller").post("/orders", { customerCode: "C-NONE" }).expect(404);
  });

  it("answers 403 to a seller outside the customer's portfolio", async () => {
    const { as } = setup();

    await as("seller").post("/orders", { customerCode: "C-OTHER" }).expect(403);
  });

  it.each(["finance", "admin"] as const)(
    "answers 403 when %s creates an order",
    async (actor) => {
      const { as, repository } = setup();

      await as(actor).post("/orders", { customerCode: "C-OWN" }).expect(403);
      expect(repository.orders.size).toBe(0);
    },
  );

  it("answers 400 without a customer code", async () => {
    const { as } = setup();

    await as("seller").post("/orders", {}).expect(400);
  });
});

describe("F05 / US-005 / RN-05 / RN-06 items", () => {
  it("adds an item with the product's list price and subtotal", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });

    const response = await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 2 })
      .expect(200);

    expect(response.body.items).toEqual([
      {
        productCode: "P001",
        description: "Product P001",
        unit: "UN",
        quantity: 2,
        unitPriceCents: 12_345,
        subtotalCents: 24_690,
        documentId: null,
      },
    ]);
    expect(response.body.totalCents).toBe(24_690);
  });

  it("adds 3 to the same line when the product is added again", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [{ productCode: "P001", quantity: 2, unitPriceCents: 12_345 }],
    });

    const response = await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 3 })
      .expect(200);

    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      productCode: "P001",
      quantity: 5,
    });
  });

  it("answers 422 with the limit message for a 51st product", async () => {
    const { as, repository } = setup();
    const lines = Array.from({ length: 50 }, (_, index) => ({
      productCode: `L${String(index).padStart(3, "0")}`,
      quantity: 1,
      unitPriceCents: 100,
    }));
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines,
    });

    const response = await as("seller")
      .post(items(orderId), { productCode: "L050", quantity: 1 })
      .expect(422);

    expect(response.body).toMatchObject({
      status: 422,
      detail: "O pedido pode ter no máximo 50 itens.",
    });
    expect(repository.orders.get(orderId)?.lines.size).toBe(50);
  });

  it.each([0, -1, 1.5, "3"])(
    "answers 400 for quantity %s",
    async (quantity) => {
      const { as, repository } = setup();
      const orderId = repository.seedOrder({
        customerCode: "C-OWN",
        sellerUserId: 1,
        lines: [{ productCode: "P001", quantity: 2, unitPriceCents: 12_345 }],
      });

      await as("seller")
        .post(items(orderId), { productCode: "P002", quantity })
        .expect(400);
      await as("seller").patch(item(orderId, "P001"), { quantity }).expect(400);
      expect(repository.orders.get(orderId)?.lines.get("P001")?.quantity).toBe(
        2,
      );
    },
  );

  it("answers 400 when a line would pass 9999 units", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [{ productCode: "P001", quantity: 9_998, unitPriceCents: 12_345 }],
    });

    await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 3 })
      .expect(400);
    expect(repository.orders.get(orderId)?.lines.get("P001")?.quantity).toBe(
      9_998,
    );
  });

  it("answers 422 for an inactive product and 404 for an unknown one (RN-04)", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });

    await as("seller")
      .post(items(orderId), { productCode: "P-OFF", quantity: 1 })
      .expect(422);
    await as("seller")
      .post(items(orderId), { productCode: "P-NONE", quantity: 1 })
      .expect(404);
  });

  it("answers 422 when the customer stopped being ACTIVE after the draft", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-BLOCKED",
      sellerUserId: 1,
    });

    await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(422);
  });

  it("changes a line's quantity and removes a line", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [
        { productCode: "P001", quantity: 5, unitPriceCents: 12_345 },
        { productCode: "P002", quantity: 1, unitPriceCents: 100_000 },
      ],
    });

    const changed = await as("seller")
      .patch(item(orderId, "P001"), { quantity: 2 })
      .expect(200);
    expect(changed.body.items).toContainEqual(
      expect.objectContaining({
        productCode: "P001",
        quantity: 2,
        subtotalCents: 24_690,
      }),
    );

    const removed = await as("seller")
      .delete(item(orderId, "P002"))
      .expect(200);
    expect(
      removed.body.items.map((i: { productCode: string }) => i.productCode),
    ).toEqual(["P001"]);
  });

  it("answers 404 for a product that is not in the order", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });

    await as("seller")
      .patch(item(orderId, "P001"), { quantity: 1 })
      .expect(404);
    await as("seller").delete(item(orderId, "P001")).expect(404);
  });
});

describe("F05 / US-005 / RN-01 totals against the available limit", () => {
  it("recalculates total, available limit, excess, and updatedAt after a change", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [{ productCode: "P002", quantity: 2, unitPriceCents: 100_000 }],
    });

    await as("seller")
      .post(items(orderId), { productCode: "P002", quantity: 1 })
      .expect(200);
    const response = await as("seller")
      .get(`/orders/${String(orderId)}`)
      .expect(200);

    expect(response.body).toMatchObject({
      totalCents: 300_000,
      availableLimitCents: 250_000,
      excessCents: 50_000,
      updatedAt: NOW.toISOString(),
    });
  });
});

describe("F05 / US-005 review regressions", () => {
  it("reuses a CREDIT_BLOCKED order of the same seller and customer", async () => {
    const { as, repository } = setup();
    const blocked = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      status: "CREDIT_BLOCKED",
    });

    const response = await as("seller")
      .post("/orders", { customerCode: "C-OWN" })
      .expect(200);

    expect(response.body).toMatchObject({
      id: blocked,
      status: "CREDIT_BLOCKED",
    });
    expect(repository.orders.size).toBe(1);
  });

  it("answers 422 when a line would pass the maximum amount", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });

    await as("seller")
      .post(items(orderId), { productCode: "P-BIG", quantity: 9_999 })
      .expect(422);
    expect(repository.orders.get(orderId)?.lines.size).toBe(0);
  });

  it("uses the current list price when an old-priced line is added to or changed", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [{ productCode: "P001", quantity: 1, unitPriceCents: 10_000 }],
    });

    const added = await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(200);
    expect(added.body.items[0]).toMatchObject({
      quantity: 2,
      unitPriceCents: 12_345,
      subtotalCents: 24_690,
    });

    repository.orders.get(orderId)?.lines.set("P001", {
      productCode: "P001",
      quantity: 2,
      unitPriceCents: 10_000,
    });
    const changed = await as("seller")
      .patch(item(orderId, "P001"), { quantity: 3 })
      .expect(200);
    expect(changed.body.items[0]).toMatchObject({
      quantity: 3,
      unitPriceCents: 12_345,
    });
  });

  it("accepts a repeated product when the order already has 50 items", async () => {
    const { as, repository } = setup();
    const lines = Array.from({ length: 50 }, (_, index) => ({
      productCode: `L${String(index).padStart(3, "0")}`,
      quantity: 1,
      unitPriceCents: 100,
    }));
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines,
    });

    const response = await as("seller")
      .post(items(orderId), { productCode: "L000", quantity: 1 })
      .expect(200);

    expect(response.body.items).toHaveLength(50);
  });

  it("answers 422 when changing a product that became inactive, but still deletes it", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      lines: [{ productCode: "P-OFF", quantity: 2, unitPriceCents: 5_000 }],
    });

    await as("seller")
      .patch(item(orderId, "P-OFF"), { quantity: 3 })
      .expect(422);
    expect(repository.orders.get(orderId)?.lines.get("P-OFF")?.quantity).toBe(
      2,
    );

    await as("seller").delete(item(orderId, "P-OFF")).expect(200);
    expect(repository.orders.get(orderId)?.lines.size).toBe(0);
  });

  it("answers 409 for a SENT_TO_ERP order", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      status: "SENT_TO_ERP",
    });

    await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(409);
  });

  it("answers a generic 500, not 400, when the stored order breaks the contract", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
    });
    repository.breakContract = true;

    const response = await as("seller")
      .get(`/orders/${String(orderId)}`)
      .expect(500);

    expect(response.body).toMatchObject({
      status: 500,
      detail: "An unexpected error occurred.",
    });
    expect(response.body).not.toHaveProperty("errors");
  });
});

describe("F05 / US-005 / RN-12 editable statuses", () => {
  it("returns a CREDIT_BLOCKED order to DRAFT on edit and records it", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      status: "CREDIT_BLOCKED",
      lines: [{ productCode: "P002", quantity: 3, unitPriceCents: 100_000 }],
    });

    const response = await as("seller")
      .patch(item(orderId, "P002"), { quantity: 1 })
      .expect(200);

    expect(response.body.status).toBe("DRAFT");
    expect(repository.history).toEqual([
      { orderId, from: "CREDIT_BLOCKED", to: "DRAFT", userId: 1, at: NOW },
    ]);
  });

  it("answers 409 when the order is not editable", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OWN",
      sellerUserId: 1,
      status: "AWAITING_FINANCE",
      lines: [{ productCode: "P001", quantity: 1, unitPriceCents: 12_345 }],
    });

    await as("seller")
      .post(items(orderId), { productCode: "P002", quantity: 1 })
      .expect(409);
    await as("seller")
      .patch(item(orderId, "P001"), { quantity: 2 })
      .expect(409);
    await as("seller").delete(item(orderId, "P001")).expect(409);
    expect(repository.orders.get(orderId)?.lines.size).toBe(1);
  });
});

describe("F05 / US-005 / RN-08 order access", () => {
  it("answers 403 to a seller on another seller's order", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OTHER",
      sellerUserId: 2,
    });

    await as("seller")
      .get(`/orders/${String(orderId)}`)
      .expect(403);
    await as("seller")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(403);
  });

  it("answers 403 to item changes when the customer left the seller's portfolio, but still reads the order", async () => {
    const { as, repository } = setup();
    // The seller's own draft whose customer now belongs to V02.
    const orderId = repository.seedOrder({
      customerCode: "C-OTHER",
      sellerUserId: 1,
      lines: [{ productCode: "P001", quantity: 2, unitPriceCents: 12_345 }],
    });
    const line = `/orders/${String(orderId)}/items/P001`;

    await as("seller")
      .post(items(orderId), { productCode: "P002", quantity: 1 })
      .expect(403);
    await as("seller").patch(line, { quantity: 5 }).expect(403);
    await as("seller").delete(line).expect(403);

    const order = repository.orders.get(orderId);
    expect([...(order?.lines.values() ?? [])]).toEqual([
      { productCode: "P001", quantity: 2, unitPriceCents: 12_345 },
    ]);
    await as("seller")
      .get(`/orders/${String(orderId)}`)
      .expect(200);
  });

  it("lets finance read any order but not change it", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OTHER",
      sellerUserId: 2,
    });

    await as("finance")
      .get(`/orders/${String(orderId)}`)
      .expect(200);
    await as("finance")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(403);
  });

  it("lets a manager change another seller's order", async () => {
    const { as, repository } = setup();
    const orderId = repository.seedOrder({
      customerCode: "C-OTHER",
      sellerUserId: 2,
    });

    await as("manager")
      .post(items(orderId), { productCode: "P001", quantity: 1 })
      .expect(200);
  });

  it("answers 401 without a session", async () => {
    const { app } = setup();

    await request(app)
      .post("/orders")
      .send({ customerCode: "C-OWN" })
      .expect(401);
    await request(app).get("/orders/1").expect(401);
    await request(app)
      .post("/orders/1/items")
      .send({ productCode: "P001", quantity: 1 })
      .expect(401);
    await request(app)
      .patch("/orders/1/items/P001")
      .send({ quantity: 1 })
      .expect(401);
    await request(app).delete("/orders/1/items/P001").expect(401);
  });

  it("answers 404 for a missing order", async () => {
    const { as } = setup();

    await as("seller").get("/orders/999").expect(404);
    await as("seller")
      .post(items(999), { productCode: "P001", quantity: 1 })
      .expect(404);
  });
});
