import request from "supertest";
import type { Response, Test } from "supertest";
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

import { customerTestEnvironment } from "../../tests/support/customer-fixtures.js";
import {
  createSubmissionErp,
  CUSTOMER_CODE,
  ERP_API_KEY,
  ERP_BASE_URL,
  INITIAL_PRICE_CENTS,
  PRODUCT_CODE,
} from "../../tests/support/order-submission-erp.js";
import { migrate, startPostgres } from "../../tests/support/postgres.js";
import type { TestPostgres } from "../../tests/support/postgres.js";
import {
  createSessionToken,
  hashSessionToken,
} from "../modules/auth/session-token.js";
import { createDatabase } from "../shared/database/create-database.js";
import type { Database } from "../shared/database/create-database.js";
import type { OrderStatus, Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Task #38 (F08, RN-12; DistriLux 2026-12-02, PM 2026-12-08): the seller or
// the manager cancels a draft or credit-blocked order. PostgreSQL and the
// simulated ERP of the F07 tests; fictional data.

const NOW = new Date("2026-12-10T15:00:00.000Z");
const STORED_AT = new Date("2026-12-01T15:00:00.000Z");
const QUANTITY = 2;
const REASON = "Customer gave up on the purchase.";

interface Actor {
  id: number;
  token: string;
}

let postgres: TestPostgres | undefined;
let database: Database;
let seller: Actor;
let otherSeller: Actor;
let manager: Actor;
let finance: Actor;
let admin: Actor;
let app: ReturnType<typeof createApp>;

async function createActor(name: string, role: Role, sellerCode?: string) {
  const token = createSessionToken();
  const user = await database.user.create({
    data: {
      name,
      role,
      sellerCode: sellerCode ?? null,
      email: `${name}@cancel.test`,
      passwordHash: "integration-fixture",
      sessions: {
        create: {
          tokenHash: hashSessionToken(token),
          createdAt: NOW,
          lastSeenAt: NOW,
        },
      },
    },
  });
  return { id: user.id, token };
}

beforeAll(async () => {
  postgres = await startPostgres(
    "order_cancel_test",
    process.env.CANCEL_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  [seller, otherSeller, manager, finance, admin] = await Promise.all([
    createActor("seller", "SELLER", "V01"),
    createActor("other-seller", "SELLER", "V02"),
    createActor("manager", "MANAGER"),
    createActor("finance", "FINANCE"),
    createActor("admin", "ADMIN"),
  ]);
  await database.customer.create({
    data: {
      code: CUSTOMER_CODE,
      legalName: "Fixture Electrical Supply",
      cnpj: "90000000000001",
      city: "Recife",
      state: "PE",
      segment: "Electrical",
      creditLimitCents: 1_000_000,
      sellerCode: "V01",
      status: "ACTIVE",
      registeredAt: STORED_AT,
      erpUpdatedAt: STORED_AT,
    },
  });
  await database.product.create({
    data: {
      code: PRODUCT_CODE,
      description: "Fixture cable",
      category: "Electrical",
      unit: "UN",
      listPriceCents: INITIAL_PRICE_CENTS,
      active: true,
      erpUpdatedAt: STORED_AT,
    },
  });
});

beforeEach(async () => {
  await database.$transaction([
    database.orderStatusHistory.deleteMany(),
    database.orderItem.deleteMany(),
    database.order.deleteMany(),
  ]);
  vi.stubGlobal("fetch", createSubmissionErp().fetch);
  app = createApp({
    database,
    environment: {
      ...customerTestEnvironment(postgres?.url),
      ERP_BASE_URL,
      ERP_API_KEY,
      ERP_ORDER_REPLAY_WINDOW_SECONDS: 600,
    },
    now: () => NOW,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

async function order(status: OrderStatus) {
  return database.order.create({
    data: {
      customerCode: CUSTOMER_CODE,
      sellerUserId: seller.id,
      status,
      totalCents: QUANTITY * INITIAL_PRICE_CENTS,
      items: {
        create: {
          productCode: PRODUCT_CODE,
          quantity: QUANTITY,
          unitPriceCents: INITIAL_PRICE_CENTS,
          subtotalCents: QUANTITY * INITIAL_PRICE_CENTS,
        },
      },
    },
  });
}

function stored(orderId: number) {
  return database.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { history: { orderBy: { id: "asc" } } },
  });
}

function as(test: Test, actor: Actor) {
  return test.set("Authorization", `Bearer ${actor.token}`);
}

const cancel = (id: number, actor: Actor = seller, body: object = {}) =>
  as(request(app).post(`/orders/${id}/cancel`), actor).send(body);

function expectProblem(response: Response, status: number) {
  expect(response.status, response.text).toBe(status);
  expect(response.headers["content-type"]).toMatch(
    /^application\/problem\+json/,
  );
}

describe("Task #38 cancelling a draft or credit-blocked order", () => {
  it("lets the seller cancel a credit-blocked order with a reason, recorded in the history", async () => {
    const blocked = await order("CREDIT_BLOCKED");

    const response = await cancel(blocked.id, seller, { reason: REASON });

    expect(response.status, response.text).toBe(200);
    expect(response.body).toMatchObject({
      id: blocked.id,
      status: "CANCELLED",
    });
    const saved = await stored(blocked.id);
    expect(saved.status).toBe("CANCELLED");
    expect(saved.history).toEqual([
      expect.objectContaining({
        from: "CREDIT_BLOCKED",
        to: "CANCELLED",
        userId: seller.id,
        note: REASON,
        at: NOW,
      }),
    ]);
  });

  it("lets the manager cancel a seller's draft without a reason", async () => {
    const draft = await order("DRAFT");

    expect((await cancel(draft.id, manager)).status).toBe(200);
    const saved = await stored(draft.id);
    expect(saved.status).toBe("CANCELLED");
    expect(saved.history.at(-1)).toMatchObject({
      from: "DRAFT",
      to: "CANCELLED",
      userId: manager.id,
      note: null,
    });
  });

  it("answers 400 to a reason longer than 500 characters", async () => {
    const draft = await order("DRAFT");

    expectProblem(
      await cancel(draft.id, seller, { reason: "x".repeat(501) }),
      400,
    );
    expect((await stored(draft.id)).status).toBe("DRAFT");
  });

  it("answers 403 to finance and admin, 404 to another seller", async () => {
    const draft = await order("DRAFT");

    expectProblem(await cancel(draft.id, finance), 403);
    expectProblem(await cancel(draft.id, admin), 403);
    expectProblem(await cancel(draft.id, otherSeller), 404);
    expect((await stored(draft.id)).status).toBe("DRAFT");
  });

  it("answers 409 to an order sent to the ERP, awaiting finance, or already cancelled", async () => {
    for (const status of ["SENT_TO_ERP", "AWAITING_FINANCE"] as const) {
      const left = await order(status);
      expectProblem(await cancel(left.id), 409);
      expect((await stored(left.id)).status).toBe(status);
    }
    const draft = await order("DRAFT");
    expect((await cancel(draft.id)).status).toBe(200);
    expectProblem(await cancel(draft.id), 409);
  });
});

describe("Task #38 a cancelled order is final and leaves the order builder", () => {
  it("opens a new empty draft for the same customer after cancelling the draft", async () => {
    const draft = await order("DRAFT");
    expect((await cancel(draft.id)).status).toBe(200);

    const opened = await as(request(app).post("/orders"), seller).send({
      customerCode: CUSTOMER_CODE,
    });

    expect(opened.status, opened.text).toBe(201);
    expect(opened.body.id).not.toBe(draft.id);
    expect(opened.body).toMatchObject({ status: "DRAFT", items: [] });
  });

  it("answers 409 to adding an item to or sending a cancelled order", async () => {
    const draft = await order("DRAFT");
    expect((await cancel(draft.id)).status).toBe(200);

    expectProblem(
      await as(request(app).post(`/orders/${draft.id}/items`), seller).send({
        productCode: PRODUCT_CODE,
        quantity: 1,
      }),
      409,
    );
    expectProblem(
      await as(request(app).post(`/orders/${draft.id}/submit`), seller).send(
        {},
      ),
      409,
    );
  });

  it("lists only cancelled orders when the listing filters by CANCELLED", async () => {
    const cancelled = await order("DRAFT");
    expect((await cancel(cancelled.id)).status).toBe(200);
    await order("CREDIT_BLOCKED");

    const listing = await as(
      request(app).get("/orders?status=CANCELLED"),
      seller,
    );

    expect(listing.status, listing.text).toBe(200);
    expect(
      listing.body.items.map((item: { id: number; status: string }) => [
        item.id,
        item.status,
      ]),
    ).toEqual([[cancelled.id, "CANCELLED"]]);
  });
});
