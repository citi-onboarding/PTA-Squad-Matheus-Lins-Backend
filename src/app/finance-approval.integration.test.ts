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
  ERP_NUMBER,
  INITIAL_PRICE_CENTS,
  PRODUCT_CODE,
  erpProblem,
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

// F08 / US-008 (RN-03, RN-07, RN-12): a credit-blocked order goes to finance,
// which approves it (sent to the ERP through the F07 submission) or refuses it.
// PostgreSQL and the simulated ERP of the F07 tests; fictional data.

const NOW = new Date("2026-12-10T15:00:00.000Z");
const STORED_AT = new Date("2026-12-01T15:00:00.000Z");
const QUANTITY = 2;
const TOTAL_CENTS = QUANTITY * INITIAL_PRICE_CENTS; // 2_000
const LIMIT_CENTS = 1_500; // below the total: the order exceeds by 500
const NEW_PRICE = 1_200;
const JUSTIFICATION = "Long-standing customer; payment promised for Friday.";
const REASON = "Too many overdue receivables this month.";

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
let erp: ReturnType<typeof createSubmissionErp>;
let app: ReturnType<typeof createApp>;

async function createActor(name: string, role: Role, sellerCode?: string) {
  const token = createSessionToken();
  const user = await database.user.create({
    data: {
      name,
      role,
      sellerCode: sellerCode ?? null,
      email: `${name}@f08.test`,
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
    "f08_finance_test",
    process.env.F08_TEST_DATABASE_URL,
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
      creditLimitCents: LIMIT_CENTS,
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
    database.receivable.deleteMany(),
    database.customer.update({
      where: { code: CUSTOMER_CODE },
      data: {
        legalName: "Fixture Electrical Supply",
        status: "ACTIVE",
        creditLimitCents: LIMIT_CENTS,
        erpUpdatedAt: STORED_AT,
      },
    }),
  ]);
  erp = createSubmissionErp();
  erp.creditLimitCents = LIMIT_CENTS;
  vi.stubGlobal("fetch", erp.fetch);
  app = financeApp();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

function financeApp(replayWindow: number | null = 600) {
  return createApp({
    database,
    environment: {
      ...customerTestEnvironment(postgres?.url),
      ERP_BASE_URL,
      ERP_API_KEY,
      ...(replayWindow === null
        ? {}
        : { ERP_ORDER_REPLAY_WINDOW_SECONDS: replayWindow }),
    },
    now: () => NOW,
  });
}

/** An order of 2 × R$ 10,00 by the seller, in the given status. */
async function order(status: OrderStatus, extra: object = {}) {
  return database.order.create({
    data: {
      customerCode: CUSTOMER_CODE,
      sellerUserId: seller.id,
      status,
      totalCents: TOTAL_CENTS,
      ...extra,
      items: {
        create: {
          productCode: PRODUCT_CODE,
          quantity: QUANTITY,
          unitPriceCents: INITIAL_PRICE_CENTS,
          subtotalCents: TOTAL_CENTS,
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

const forward = (
  id: number,
  actor: Actor,
  body: object = { justification: JUSTIFICATION },
) =>
  as(request(app).post(`/orders/${id}/forward-to-finance`), actor).send(body);
const approve = (id: number, actor: Actor = finance, body: object = {}) =>
  as(request(app).post(`/orders/${id}/finance-approval`), actor)
    .send(body)
    .timeout({ deadline: 25_000 });
const refuse = (
  id: number,
  actor: Actor = finance,
  body: object = { reason: REASON },
) => as(request(app).post(`/orders/${id}/finance-refusal`), actor).send(body);
const queue = (actor: Actor) => as(request(app).get("/finance/queue"), actor);

function expectProblem(response: Response, status: number, code?: string) {
  expect(response.status, response.text).toBe(status);
  expect(response.headers["content-type"]).toMatch(
    /^application\/problem\+json/,
  );
  if (code !== undefined) expect(response.body).toMatchObject({ code });
}

/** Forwards a credit-blocked order and returns its id, awaiting finance. */
async function awaiting() {
  const blocked = await order("CREDIT_BLOCKED");
  const response = await forward(blocked.id, seller);
  expect(response.status, response.text).toBe(200);
  return blocked.id;
}

describe(
  "F08 / US-008 forwarding a credit-blocked order",
  { timeout: 60_000 },
  () => {
    it("lets the seller forward it with a justification, recorded in the history", async () => {
      const blocked = await order("CREDIT_BLOCKED");

      const response = await forward(blocked.id, seller);

      expect(response.status, response.text).toBe(200);
      expect(response.body).toMatchObject({
        id: blocked.id,
        status: "AWAITING_FINANCE",
        forwardJustification: JUSTIFICATION,
      });
      const saved = await stored(blocked.id);
      expect(saved).toMatchObject({
        status: "AWAITING_FINANCE",
        forwardJustification: JUSTIFICATION,
      });
      expect(saved.history).toEqual([
        expect.objectContaining({
          from: "CREDIT_BLOCKED",
          to: "AWAITING_FINANCE",
          userId: seller.id,
          note: JUSTIFICATION,
          at: NOW,
        }),
      ]);
    });

    it("lets the manager forward a seller's order", async () => {
      const blocked = await order("CREDIT_BLOCKED");

      expect((await forward(blocked.id, manager)).status).toBe(200);
      expect((await stored(blocked.id)).status).toBe("AWAITING_FINANCE");
    });

    it("refuses an empty or too long justification with 400", async () => {
      const blocked = await order("CREDIT_BLOCKED");

      expectProblem(
        await forward(blocked.id, seller, { justification: "   " }),
        400,
      );
      expectProblem(
        await forward(blocked.id, seller, { justification: "x".repeat(501) }),
        400,
      );
      expect((await stored(blocked.id)).status).toBe("CREDIT_BLOCKED");
    });

    it("answers 404 to another seller, 403 to finance and admin, 409 to an order not blocked", async () => {
      const blocked = await order("CREDIT_BLOCKED");
      const draft = await order("DRAFT");

      expectProblem(await forward(blocked.id, otherSeller), 404);
      expectProblem(await forward(blocked.id, finance), 403);
      expectProblem(await forward(blocked.id, admin), 403);
      expectProblem(await forward(draft.id, seller), 409);
      expect((await stored(blocked.id)).status).toBe("CREDIT_BLOCKED");
    });
  },
);

describe("F08 / US-008 the finance queue", { timeout: 60_000 }, () => {
  it("shows finance the customer, seller, total, available limit, excess, and justification", async () => {
    const id = await awaiting();
    await order("CREDIT_BLOCKED"); // not forwarded: stays out of the queue

    const response = await queue(finance);

    expect(response.status, response.text).toBe(200);
    expect(response.body).toEqual({
      items: [
        {
          id,
          customerCode: CUSTOMER_CODE,
          customerName: "Fixture Electrical Supply",
          sellerName: "seller",
          totalCents: TOTAL_CENTS,
          availableLimitCents: LIMIT_CENTS,
          excessCents: TOTAL_CENTS - LIMIT_CENTS,
          justification: JUSTIFICATION,
          forwardedAt: NOW.toISOString(),
        },
      ],
    });
  });

  it("answers 403 to a seller, the manager, and admin", async () => {
    for (const actor of [seller, manager, admin])
      expectProblem(await queue(actor), 403);
  });
});

describe("F08 / US-008 finance approval", { timeout: 60_000 }, () => {
  it("sends the approved order to the ERP and records the approval", async () => {
    const id = await awaiting();

    const response = await approve(id);

    expect(response.status, response.text).toBe(200);
    expect(response.body).toMatchObject({
      id,
      status: "SENT_TO_ERP",
      erpOrderNumber: ERP_NUMBER,
    });
    expect(erp.orders.size).toBe(1);
    const saved = await stored(id);
    expect(saved).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: ERP_NUMBER,
      financeDecisionByUserId: finance.id,
      financeDecisionAt: NOW,
    });
    expect(
      saved.history
        .slice(1)
        .map(({ from, to, userId }) => ({ from, to, userId })),
    ).toEqual([
      { from: "AWAITING_FINANCE", to: "APPROVED", userId: finance.id },
      { from: "APPROVED", to: "SUBMITTING", userId: finance.id },
      { from: "SUBMITTING", to: "SENT_TO_ERP", userId: finance.id },
    ]);
  });

  it("creates one ERP order when the same order is approved twice", async () => {
    const id = await awaiting();

    const responses = await Promise.all([approve(id), approve(id)]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(erp.orders.size).toBe(1);
    expectProblem(await approve(id), 409);
    expect(erp.orders.size).toBe(1);
  });

  it("answers 422 and keeps the order awaiting when the customer is no longer active", async () => {
    const id = await awaiting();
    erp.customerStatus = "INATIVO";

    expectProblem(await approve(id), 422, "CUSTOMER_NOT_ACTIVE");
    expect((await stored(id)).status).toBe("AWAITING_FINANCE");
    expect(erp.creates).toHaveLength(0);
  });

  it("returns the price review, keeps the order awaiting, and sends it once confirmed", async () => {
    const id = await awaiting();
    erp.priceCents = NEW_PRICE;

    const review = await approve(id);

    expectProblem(review, 409, "PRICE_CHANGED");
    expect((await stored(id)).status).toBe("AWAITING_FINANCE");
    const confirmed = await approve(id, finance, {
      confirmPrices: true,
      priceReviewId: review.body.priceReviewId,
    });
    expect(confirmed.status, confirmed.text).toBe(200);
    expect(confirmed.body).toMatchObject({ status: "SENT_TO_ERP" });
    expect(erp.orders.size).toBe(1);
  });

  it("answers 403 to a seller, the manager, and admin", async () => {
    const id = await awaiting();

    for (const actor of [seller, manager, admin])
      expectProblem(await approve(id, actor), 403);
    expect((await stored(id)).status).toBe("AWAITING_FINANCE");
  });

  it("does not block by credit the seller's retry of a failed approved send", async () => {
    const id = await awaiting();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    };
    expectProblem(await approve(id), 502, "SUBMIT_ERROR");
    expect((await stored(id)).status).toBe("SUBMIT_ERROR");

    erp.onCreate = (_attempt, accept) => accept();
    const retry = await as(
      request(financeApp(null)).post(`/orders/${id}/submit`),
      seller,
    )
      .send({})
      .timeout({ deadline: 25_000 });

    expect(retry.status, retry.text).toBe(200);
    expect(retry.body).toMatchObject({ status: "SENT_TO_ERP" });
    expect(erp.orders.size).toBe(1);
  });
});

describe("F08 / US-008 finance refusal", { timeout: 60_000 }, () => {
  it("rejects the order with a reason the seller sees in the detail", async () => {
    const id = await awaiting();

    const response = await refuse(id);

    expect(response.status, response.text).toBe(200);
    expect(response.body).toMatchObject({
      id,
      status: "REJECTED",
      refusalReason: REASON,
    });
    const saved = await stored(id);
    expect(saved).toMatchObject({
      status: "REJECTED",
      refusalReason: REASON,
      financeDecisionByUserId: finance.id,
      financeDecisionAt: NOW,
    });
    expect(saved.history.at(-1)).toMatchObject({
      from: "AWAITING_FINANCE",
      to: "REJECTED",
      userId: finance.id,
      note: REASON,
    });
    const detail = await as(request(app).get(`/orders/${id}`), seller);
    expect(detail.status, detail.text).toBe(200);
    expect(detail.body).toMatchObject({
      status: "REJECTED",
      forwardJustification: JUSTIFICATION,
      refusalReason: REASON,
    });
  });

  it("answers 400 to an empty or too long reason, 403 to other roles, 409 when already refused", async () => {
    const id = await awaiting();

    expectProblem(await refuse(id, finance, { reason: "" }), 400);
    expectProblem(await refuse(id, finance, { reason: "x".repeat(501) }), 400);
    for (const actor of [seller, manager, admin])
      expectProblem(await refuse(id, actor), 403);
    expect((await stored(id)).status).toBe("AWAITING_FINANCE");

    expect((await refuse(id)).status).toBe(200);
    expectProblem(await refuse(id), 409);
  });
});

describe(
  "F08 / US-008 orders awaiting finance in tracking",
  { timeout: 60_000 },
  () => {
    it("shows the justification in the detail and lists by the finance statuses", async () => {
      const id = await awaiting();

      const detail = await as(request(app).get(`/orders/${id}`), seller);
      expect(detail.status, detail.text).toBe(200);
      expect(detail.body).toMatchObject({
        status: "AWAITING_FINANCE",
        forwardJustification: JUSTIFICATION,
        refusalReason: null,
      });

      const listing = await as(
        request(app).get("/orders?status=AWAITING_FINANCE"),
        seller,
      );
      expect(listing.status, listing.text).toBe(200);
      expect(listing.body.items.map((item: { id: number }) => item.id)).toEqual(
        [id],
      );
      for (const status of ["APPROVED", "REJECTED"])
        expect(
          (await as(request(app).get(`/orders?status=${status}`), seller))
            .status,
        ).toBe(200);
    });

    it("refuses item changes while the order awaits finance", async () => {
      const id = await awaiting();

      const response = await as(
        request(app).patch(`/orders/${id}/items/${PRODUCT_CODE}`),
        seller,
      ).send({ quantity: 3 });

      expectProblem(response, 409);
    });
  },
);

describe("F17 / US-017 / RN-08 / RN-12 finance alerts", () => {
  const path = "/alerts/awaiting-finance";
  const olderEntry = new Date("2026-12-07T14:00:00.000Z");
  const oneBusinessDayAgo = new Date("2026-12-09T15:00:00.000Z");
  const recentEntry = new Date("2026-12-10T14:00:00.000Z");

  async function recordFinanceEntry(orderId: number, at: Date) {
    await database.orderStatusHistory.create({
      data: {
        orderId,
        from: "CREDIT_BLOCKED",
        to: "AWAITING_FINANCE",
        userId: seller.id,
        at,
      },
    });
  }

  it("answers 401 without a session", async () => {
    expectProblem(await request(app).get(path), 401);
  });

  it.each(["seller", "finance", "admin"] as const)(
    "answers 403 to %s",
    async (role) => {
      expectProblem(
        await as(request(app).get(path), { seller, finance, admin }[role]),
        403,
      );
    },
  );

  it("returns the exact response contract for qualifying orders across sellers", async () => {
    const first = await order("AWAITING_FINANCE");
    const second = await order("AWAITING_FINANCE", {
      sellerUserId: otherSeller.id,
    });
    await recordFinanceEntry(first.id, olderEntry);
    await recordFinanceEntry(second.id, olderEntry);

    const response = await as(request(app).get(path), manager);

    expect(response.status, response.text).toBe(200);
    expect(response.body).toEqual({
      items: expect.arrayContaining(
        [
          [first.id, "seller"],
          [second.id, "other-seller"],
        ].map(([orderId, sellerName]) => ({
          orderId,
          customerName: "Fixture Electrical Supply",
          sellerName,
          totalCents: TOTAL_CENTS,
          forwardedAt: olderEntry.toISOString(),
          businessDaysWaiting: 3,
        })),
      ),
    });
    expect(response.body.items).toHaveLength(2);
  });

  it("includes only currently awaiting orders strictly beyond one business day", async () => {
    const atThreshold = await order("AWAITING_FINANCE");
    const overdue = await order("AWAITING_FINANCE");
    const rejected = await order("REJECTED");
    await recordFinanceEntry(atThreshold.id, oneBusinessDayAgo);
    await recordFinanceEntry(
      overdue.id,
      new Date(oneBusinessDayAgo.getTime() - 1),
    );
    await recordFinanceEntry(rejected.id, olderEntry);

    const response = await as(request(app).get(path), manager);

    expect(response.status, response.text).toBe(200);
    expect(response.body.items).toEqual([
      expect.objectContaining({ orderId: overdue.id, businessDaysWaiting: 1 }),
    ]);
  });

  it("uses the latest finance entry for both age and the recorded timestamp", async () => {
    const recent = await order("AWAITING_FINANCE");
    const overdue = await order("AWAITING_FINANCE");
    const latestOverdueEntry = new Date("2026-12-08T14:00:00.000Z");
    for (const entry of [recent, overdue]) {
      await recordFinanceEntry(entry.id, olderEntry);
    }
    await recordFinanceEntry(recent.id, recentEntry);
    await recordFinanceEntry(overdue.id, latestOverdueEntry);

    const response = await as(request(app).get(path), manager);

    expect(response.status, response.text).toBe(200);
    expect(response.body.items).toEqual([
      expect.objectContaining({
        orderId: overdue.id,
        forwardedAt: latestOverdueEntry.toISOString(),
        businessDaysWaiting: 2,
      }),
    ]);
  });

  it("returns an empty list for an old order with no finance history", async () => {
    await order("AWAITING_FINANCE", { createdAt: olderEntry });

    const response = await as(request(app).get(path), manager);

    expect(response.status, response.text).toBe(200);
    expect(response.body).toEqual({ items: [] });
  });
});
