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
  timeoutError,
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

const NOW = new Date("2026-12-02T15:00:00.000Z");
const STORED_AT = new Date("2026-11-29T15:00:00.000Z");
const REFUSAL = "Produto indisponível para este pedido.";
const QUANTITY = 2;
const NEW_PRICE = 1_500;
const LATEST_PRICE = 1_800;

interface Actor {
  id: number;
  token: string;
}

let postgres: TestPostgres | undefined;
let database: Database;
let independentDatabase: Database;
let seller: Actor;
let manager: Actor;
let finance: Actor;
let admin: Actor;
let otherSeller: Actor;
let erp: ReturnType<typeof createSubmissionErp>;
let app: ReturnType<typeof createApp>;
let independentApp: ReturnType<typeof createApp>;

async function createActor(name: string, role: Role, sellerCode?: string) {
  const token = createSessionToken();
  const user = await database.user.create({
    data: {
      name,
      role,
      sellerCode: sellerCode ?? null,
      email: `${name}@f07.test`,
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
    "f07_submission_test",
    process.env.F07_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  independentDatabase = createDatabase(postgres.url);
  [seller, manager, finance, admin, otherSeller] = await Promise.all([
    createActor("seller", "SELLER", "V01"),
    createActor("manager", "MANAGER"),
    createActor("finance", "FINANCE"),
    createActor("admin", "ADMIN"),
    createActor("other-seller", "SELLER", "V02"),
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
    database.receivable.deleteMany(),
    database.customer.update({
      where: { code: CUSTOMER_CODE },
      data: {
        sellerCode: "V01",
        status: "ACTIVE",
        creditLimitCents: 1_000_000,
        erpUpdatedAt: STORED_AT,
      },
    }),
  ]);
  erp = createSubmissionErp();
  vi.stubGlobal("fetch", erp.fetch);
  app = submissionApp(database);
  independentApp = submissionApp(independentDatabase);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await database?.$disconnect();
  await independentDatabase?.$disconnect();
  await postgres?.stop();
});

function submissionApp(
  db: Database,
  options: { replayWindow?: number | null; now?: Date } = {},
) {
  const { replayWindow = 600, now = NOW } = options;
  return createApp({
    database: db,
    environment: {
      ...customerTestEnvironment(postgres?.url),
      ERP_BASE_URL,
      ERP_API_KEY,
      ...(replayWindow === null
        ? {}
        : { ERP_ORDER_REPLAY_WINDOW_SECONDS: replayWindow }),
    },
    now: () => now,
  });
}

async function draft({
  status = "DRAFT",
  key = null,
  erpOrderNumber = null,
  quantity = QUANTITY,
}: {
  status?: OrderStatus;
  key?: string | null;
  erpOrderNumber?: number | null;
  quantity?: number;
} = {}) {
  return database.order.create({
    data: {
      customerCode: CUSTOMER_CODE,
      sellerUserId: seller.id,
      status,
      submissionKey: key,
      erpOrderNumber,
      totalCents: quantity * INITIAL_PRICE_CENTS,
      items: {
        create: {
          productCode: PRODUCT_CODE,
          quantity,
          unitPriceCents: INITIAL_PRICE_CENTS,
          subtotalCents: quantity * INITIAL_PRICE_CENTS,
        },
      },
    },
  });
}

/** Reads committed state through a pool independent of the main request. */
function stored(orderId: number) {
  return independentDatabase.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { items: true, history: { orderBy: { id: "asc" } } },
  });
}

function asActor(test: Test, actor: Actor) {
  return test.set("Authorization", `Bearer ${actor.token}`);
}

function submit(
  orderId: number,
  actor: Actor = seller,
  instance = app,
  body: object = {},
) {
  return asActor(request(instance).post(`/orders/${orderId}/submit`), actor)
    .send(body)
    .timeout({ deadline: 25_000 });
}

function edit(orderId: number, quantity: number, instance = app) {
  return asActor(
    request(instance).patch(`/orders/${orderId}/items/${PRODUCT_CODE}`),
    seller,
  )
    .send({ quantity })
    .timeout({ deadline: 10_000 });
}

function expectProblem(response: Response, status: number, code?: string) {
  expect(response.status, response.text).toBe(status);
  expect(response.headers["content-type"]).toMatch(
    /^application\/problem\+json/,
  );
  expect(response.body).toMatchObject({
    type: expect.any(String),
    status,
    title: expect.any(String),
    detail: expect.any(String),
    instance: expect.any(String),
    ...(code === undefined ? {} : { code }),
  });
}

function expectSent(response: Response) {
  expect([200, 201], response.text).toContain(response.status);
  expect(response.body).toMatchObject({
    status: "SENT_TO_ERP",
    erpOrderNumber: ERP_NUMBER,
  });
}

function expectNoErpCalls() {
  expect(erp.calls).toHaveLength(0);
  expect(erp.creates).toHaveLength(0);
  expect(erp.orders.size).toBe(0);
}

function expectNoCreate() {
  expect(erp.creates).toHaveLength(0);
  expect(erp.orders.size).toBe(0);
}

function expectCreate(orderId: number, quantity = QUANTITY) {
  expect(erp.creates).toHaveLength(1);
  expect(erp.creates[0]).toMatchObject({
    key: expect.stringMatching(/\S/),
    body: {
      cliente: CUSTOMER_CODE,
      itens: [{ produto: PRODUCT_CODE, quantidade: quantity }],
      referenciaPortal: String(orderId),
    },
  });
  expect(erp.creates[0]?.body).toStrictEqual({
    cliente: CUSTOMER_CODE,
    itens: [{ produto: PRODUCT_CODE, quantidade: quantity }],
    referenciaPortal: String(orderId),
  });
  const posts = erp.calls.filter(({ method }) => method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0]?.path).toBe("/v1/pedidos");
  expect(posts[0]?.headers.get("Idempotency-Key")).toBe(erp.creates[0]?.key);
  expect(posts[0]?.headers.get("X-Api-Key")).toBe(ERP_API_KEY);
  expect(posts[0]?.headers.get("Content-Type")).toMatch(/^application\/json/);
  expect(erp.orders.size).toBe(1);
}

function expectIdenticalCreates(count: number) {
  expect(erp.creates).toHaveLength(count);
  const original = erp.creates[0];
  expect(original?.key).toMatch(/\S/);
  expect(new Set(erp.creates.map(({ key }) => key))).toEqual(
    new Set([original?.key]),
  );
  expect(new Set(erp.creates.map(({ rawBody }) => rawBody))).toEqual(
    new Set([original?.rawBody]),
  );
  const posts = erp.calls.filter(({ method }) => method === "POST");
  expect(posts).toHaveLength(count);
  for (const post of posts) {
    expect(post.path).toBe("/v1/pedidos");
    expect(post.headers.get("Idempotency-Key")).toBe(original?.key);
    expect(post.headers.get("X-Api-Key")).toBe(ERP_API_KEY);
    expect(post.headers.get("Content-Type")).toMatch(/^application\/json/);
  }
}

/** A gate that fails promptly when a request returns before reaching the expected HTTP stage. */
function gate() {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { enter, entered, release, released };
}

function start(test: Test) {
  return test.then((response) => response);
}

async function expectGate(
  entered: Promise<void>,
  ...pending: Promise<Response>[]
) {
  const result = await Promise.race([entered, ...pending]);
  expect(
    result,
    result === undefined
      ? undefined
      : `Request returned early: HTTP ${result.status} ${result.text}`,
  ).toBeUndefined();
}

async function reviewPrices(orderId: number) {
  erp.priceCents = NEW_PRICE;
  const response = await submit(orderId);
  expectProblem(response, 409, "PRICE_CHANGED");
  return response;
}

/** The exact wire format for binding the review is still under product review. */
function confirm(review: Response) {
  const reviewId: unknown = review.body.priceReviewId;
  return {
    confirmPrices: true,
    ...(typeof reviewId === "string" ? { priceReviewId: reviewId } : {}),
  };
}

describe("F07 / US-007 test boundary controls", () => {
  it("reads a real draft through real session authentication and PostgreSQL", async () => {
    const order = await draft();
    const response = await asActor(
      request(app).get(`/orders/${order.id}`),
      seller,
    );
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "DRAFT", totalCents: 2_000 });
    expect((await stored(order.id)).items).toHaveLength(1);
    expectNoErpCalls();
  });

  it("models the observed 201 replay, 409 mismatch, and single original ERP order", async () => {
    const reference = "f07-http-fixture-replay";
    const payload = {
      cliente: CUSTOMER_CODE,
      itens: [{ produto: PRODUCT_CODE, quantidade: 1 }],
      referenciaPortal: reference,
    };
    const create = (quantity: number) =>
      erp.fetch(`${ERP_BASE_URL}/v1/pedidos`, {
        method: "POST",
        headers: {
          "Idempotency-Key": "fixture-replay",
          "X-Api-Key": ERP_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...payload,
          itens: [{ produto: PRODUCT_CODE, quantidade: quantity }],
        }),
      });
    const first = await create(1);
    const replay = await create(1);
    const changed = await create(2);

    expect([first.status, replay.status, changed.status]).toEqual([
      201, 201, 409,
    ]);
    const original: unknown = await first.json();
    expect(await replay.json()).toEqual(original);
    expect(original).toMatchObject({
      numero: ERP_NUMBER,
      criadoEm: expect.any(String),
      referenciaPortal: reference,
      itens: [{ produto: PRODUCT_CODE, quantidade: 1 }],
    });
    expect(await changed.json()).toMatchObject({
      status: 409,
      title: expect.stringMatching(/Conflito de idempotência/),
    });
    expect(erp.orders.size).toBe(1);
    const listing = await erp.fetch(`${ERP_BASE_URL}/v1/pedidos`, {
      headers: { "X-Api-Key": ERP_API_KEY },
    });
    expect(await listing.json()).toMatchObject({ dados: [original], total: 1 });
  });
});

describe("F07 / US-007 submission acquisition and persistence", () => {
  it("AC01 and AC22 send the exact ERP request and persist acceptance and actor history", async () => {
    const order = await draft();
    expectSent(await submit(order.id));
    expectCreate(order.id);
    expect(erp.calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: "GET",
          path: `/v1/produtos/${PRODUCT_CODE}`,
        }),
        expect.objectContaining({
          method: "GET",
          path: `/v1/clientes/${CUSTOMER_CODE}`,
        }),
        expect.objectContaining({ method: "GET", path: "/v1/titulos" }),
      ]),
    );
    expect(
      erp.calls
        .find(({ path }) => path === "/v1/titulos")
        ?.query.get("cliente"),
    ).toBe(CUSTOMER_CODE);
    const result = await stored(order.id);
    expect(result).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: ERP_NUMBER,
      submissionKey: erp.creates[0]?.key,
    });
    expect(result.history).toEqual([
      expect.objectContaining({
        from: "DRAFT",
        to: "SUBMITTING",
        userId: seller.id,
        at: NOW,
      }),
      expect.objectContaining({
        from: "SUBMITTING",
        to: "SENT_TO_ERP",
        userId: seller.id,
        at: NOW,
      }),
    ]);
  });

  it("AC02 avoids a second ERP call when the same order is submitted consecutively", async () => {
    const order = await draft();
    expectSent(await submit(order.id));
    const accepted = await stored(order.id);
    const callCount = erp.calls.length;

    const repeat = await submit(order.id);

    expectProblem(repeat, 409);
    expect(erp.calls).toHaveLength(callCount);
    expectCreate(order.id);
    expect(await stored(order.id)).toEqual(accepted);
  });

  it("AC03 overlaps preflight in two app instances while the same PostgreSQL order is DRAFT", async () => {
    const order = await draft();
    const preflight = gate();
    let arrivals = 0;
    erp.onProduct = async () => {
      arrivals += 1;
      if (arrivals === 2) preflight.enter();
      await preflight.released;
    };
    const first = start(submit(order.id));
    const second = start(submit(order.id, manager, independentApp));
    try {
      await expectGate(preflight.entered, first, second);
      expect((await stored(order.id)).status).toBe("DRAFT");
    } finally {
      preflight.release();
      await Promise.allSettled([first, second]);
    }

    const replies = await Promise.all([first, second]);
    expect(
      replies.filter((reply) => reply.status >= 200 && reply.status < 300),
    ).toHaveLength(1);
    for (const reply of replies) {
      if (reply.status === 409) expectProblem(reply, 409);
      else expectSent(reply);
    }
    expectCreate(order.id);
    const result = await stored(order.id);
    expect(result.status).toBe("SENT_TO_ERP");
    expect(result.history.map(({ from, to }) => [from, to])).toEqual([
      ["DRAFT", "SUBMITTING"],
      ["SUBMITTING", "SENT_TO_ERP"],
    ]);
    expect(result.history[0]?.userId).toBe(result.history[1]?.userId);
  });

  it("rejects a simultaneous submit even after the winner's refusal restores DRAFT", async () => {
    const order = await draft();
    const checks = [gate(), gate()] as const;
    let arrivals = 0;
    erp.onProduct = async () => {
      const check = checks[arrivals++];
      if (!check) throw new Error("Unexpected product check.");
      check.enter();
      await check.released;
    };
    erp.onCreate = () => erpProblem(422, REFUSAL);
    const first = start(submit(order.id));
    const second = start(submit(order.id, manager, independentApp));
    try {
      await expectGate(checks[1].entered, first, second);
      expect((await stored(order.id)).status).toBe("DRAFT");
      checks[0].release();
      const refused = await Promise.race([
        first.then((response) => ({ response, winner: first })),
        second.then((response) => ({ response, winner: second })),
      ]);
      expectProblem(refused.response, 422);
      expect((await stored(order.id)).status).toBe("DRAFT");
      checks[1].release();
      const other = refused.winner === first ? second : first;
      expectProblem(await other, 409, "ORDER_CHANGED");
    } finally {
      for (const check of checks) check.release();
      await Promise.allSettled([first, second]);
    }

    expect(erp.creates).toHaveLength(1);
    expect(erp.orders.size).toBe(0);
    expect(await stored(order.id)).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
      submissionPayload: null,
      history: [
        expect.objectContaining({ from: "DRAFT", to: "SUBMITTING" }),
        expect.objectContaining({ from: "SUBMITTING", to: "DRAFT" }),
      ],
    });
  });

  it("AC04 and AC08 expose the committed key at dispatch and reject a second active submit", async () => {
    const order = await draft();
    const upstream = gate();
    let atDispatch: Awaited<ReturnType<typeof stored>> | undefined;
    erp.onCreate = async (_attempt, accept) => {
      atDispatch = await stored(order.id);
      upstream.enter();
      await upstream.released;
      return accept();
    };
    const first = start(submit(order.id));
    try {
      await expectGate(upstream.entered, first);
      expect(atDispatch).toMatchObject({
        status: "SUBMITTING",
        submissionKey: expect.stringMatching(/\S/),
        erpOrderNumber: null,
        history: [
          expect.objectContaining({
            from: "DRAFT",
            to: "SUBMITTING",
            userId: seller.id,
            at: NOW,
          }),
        ],
      });
      expect(atDispatch?.submissionKey).toBe(erp.creates[0]?.key);
      expect(atDispatch?.submissionPayload).toBe(erp.creates[0]?.rawBody);
      expect(atDispatch?.submissionStartedAt).toEqual(NOW);

      expectProblem(await submit(order.id, manager, independentApp), 409);
      expectProblem(await edit(order.id, 4, independentApp), 409);
      expect(erp.creates).toHaveLength(1);
      expect(erp.orders.size).toBe(0);
    } finally {
      upstream.release();
      await Promise.allSettled([first]);
    }

    expectSent(await first);
    expectCreate(order.id);
    expect((await stored(order.id)).items[0]?.quantity).toBe(QUANTITY);
  });

  it("AC05 leaves an already sent order unchanged without ERP traffic", async () => {
    const order = await draft({
      status: "SENT_TO_ERP",
      key: "already-sent",
      erpOrderNumber: ERP_NUMBER,
    });
    const before = await stored(order.id);
    const response = await submit(order.id);

    expectProblem(response, 409);
    expectNoErpCalls();
    expect(await stored(order.id)).toEqual(before);
  });

  it("rejects an old preflight snapshot after a real concurrent item edit", async () => {
    const order = await draft();
    const preflight = gate();
    erp.onProduct = async () => {
      preflight.enter();
      await preflight.released;
    };
    const pending = start(submit(order.id));
    try {
      await expectGate(preflight.entered, pending);
      expect((await edit(order.id, 3, independentApp)).status).toBe(200);
    } finally {
      preflight.release();
      await Promise.allSettled([pending]);
    }

    expectProblem(await pending, 409);
    expectNoCreate();
    expect(await stored(order.id)).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
      totalCents: 3_000,
      items: [expect.objectContaining({ quantity: 3 })],
      history: [],
    });
  });
});

describe("F07 / RN-07 ambiguous submission outcomes", () => {
  it("AC06 recovers the original order after the ERP accepts and the response times out", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      const receipt = accept();
      if (erp.creates.length === 1) throw timeoutError();
      return receipt;
    };

    expectSent(await submit(order.id));
    expectIdenticalCreates(2);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: ERP_NUMBER,
      submissionKey: erp.creates[0]?.key,
    });
  });

  it("AC07, AC09 and AC24 keep the key on exhaustion and recover the exact original payload on user retry", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    };

    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expectIdenticalCreates(4);
    expect(erp.orders.size).toBe(1);
    const failed = await stored(order.id);
    expect(failed).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
      submissionPayload: erp.creates[0]?.rawBody,
      erpOrderNumber: null,
    });
    expect(failed.history).toEqual([
      expect.objectContaining({
        from: "DRAFT",
        to: "SUBMITTING",
        userId: seller.id,
        at: NOW,
      }),
      expect.objectContaining({
        from: "SUBMITTING",
        to: "SUBMIT_ERROR",
        userId: seller.id,
        at: NOW,
      }),
    ]);

    erp.onCreate = (_attempt, accept) => accept();
    const retryApp = submissionApp(independentDatabase, { replayWindow: null });
    expectSent(await submit(order.id, manager, retryApp));
    expectIdenticalCreates(5);
    expect(erp.orders.size).toBe(1);
    const accepted = await stored(order.id);
    expect(accepted).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: ERP_NUMBER,
      submissionKey: failed.submissionKey,
      submissionPayload: failed.submissionPayload,
      items: [expect.objectContaining({ unitPriceCents: INITIAL_PRICE_CENTS })],
    });
    expect(accepted.history.slice(2)).toEqual([
      expect.objectContaining({
        from: "SUBMIT_ERROR",
        to: "SUBMITTING",
        userId: manager.id,
        at: NOW,
      }),
      expect.objectContaining({
        from: "SUBMITTING",
        to: "SENT_TO_ERP",
        userId: manager.id,
        at: NOW,
      }),
    ]);
  });

  it.each([429, 503])(
    "AC23 retries ERP %i with the same key and body after Retry-After",
    async (status) => {
      const order = await draft();
      const receivedAt: number[] = [];
      erp.onCreate = (_attempt, accept) => {
        receivedAt.push(performance.now());
        return erp.creates.length === 1
          ? erpProblem(status, "Aguarde.", { "Retry-After": "1" })
          : accept();
      };

      expectSent(await submit(order.id));
      expectIdenticalCreates(2);
      // Allow small timer rounding while detecting an immediate retry.
      expect(
        (receivedAt[1] ?? 0) - (receivedAt[0] ?? 0),
      ).toBeGreaterThanOrEqual(950);
      expect(erp.orders.size).toBe(1);
      expect((await stored(order.id)).erpOrderNumber).toBe(ERP_NUMBER);
    },
  );

  it("keeps the identity after a hypothetical 422 following an accepted request with a lost response", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      if (erp.creates.length === 1) {
        accept();
        throw timeoutError();
      }
      return erpProblem(422, REFUSAL);
    };

    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expectIdenticalCreates(2);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
      submissionPayload: erp.creates[0]?.rawBody,
      erpOrderNumber: null,
    });
    expectProblem(await edit(order.id, 3), 409);
    expect((await stored(order.id)).items[0]?.quantity).toBe(QUANTITY);
  });

  it("retains a possibly accepted key when a later user retry receives 422", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    };
    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    const failed = await stored(order.id);

    erp.onCreate = () => erpProblem(422, REFUSAL);
    expectProblem(
      await submit(order.id, manager, independentApp),
      502,
      "SUBMIT_ERROR",
    );
    expectIdenticalCreates(5);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      submissionKey: failed.submissionKey,
      submissionPayload: failed.submissionPayload,
      status: "SUBMIT_ERROR",
      erpOrderNumber: null,
    });

    erp.onCreate = (_attempt, accept) => accept();
    expectSent(await submit(order.id, manager, independentApp));
    expectIdenticalCreates(6);
    expect(erp.orders.size).toBe(1);
  });

  it("keeps the key for diagnosis on a hypothetical ERP key conflict", async () => {
    const order = await draft();
    erp.onCreate = () => erpProblem(409, "Conflito de idempotência");

    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expectIdenticalCreates(1);
    expect(erp.orders.size).toBe(0);
    expect(await stored(order.id)).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
      submissionPayload: erp.creates[0]?.rawBody,
      erpOrderNumber: null,
    });
  });

  it("does not finalize a malformed ERP acceptance and preserves the key", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return globalThis.Response.json(
        { numero: "invalid", status: "RECEBIDO" },
        { status: 201 },
      );
    };

    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expect(erp.creates.length).toBeGreaterThan(0);
    expectIdenticalCreates(erp.creates.length);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
      submissionPayload: erp.creates[0]?.rawBody,
      erpOrderNumber: null,
      items: [expect.objectContaining({ unitPriceCents: INITIAL_PRICE_CENTS })],
    });
  });

  it("does not finalize a well-formed ERP receipt that references another order", async () => {
    const order = await draft();
    erp.onCreate = (attempt, accept) => {
      accept();
      const original = erp.orders.get(attempt.key)?.record;
      if (!original) throw new Error("The fixture did not store an order.");
      return globalThis.Response.json(
        { ...original, referenciaPortal: "other-portal-order" },
        { status: 201 },
      );
    };

    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expect(erp.creates.length).toBeGreaterThan(0);
    expectIdenticalCreates(erp.creates.length);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
      submissionPayload: erp.creates[0]?.rawBody,
      erpOrderNumber: null,
    });
  });

  it("preserves the original identity if PostgreSQL rejects finalization after ERP acceptance", async () => {
    const order = await draft();
    // Fail the actual database write after upstream acceptance, without mocking the repository.
    await independentDatabase.$executeRaw`
      CREATE FUNCTION f07_fail_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'F07 test fault during local finalization';
      END;
      $$`;
    try {
      await independentDatabase.$executeRaw`
        CREATE TRIGGER f07_fail_acceptance BEFORE UPDATE ON "Order"
        FOR EACH ROW WHEN (NEW.status = 'SENT_TO_ERP')
        EXECUTE FUNCTION f07_fail_acceptance()`;
      const response = await submit(order.id);

      expect([500, 502], response.text).toContain(response.status);
      expectProblem(
        response,
        response.status,
        response.status === 502 ? "SUBMIT_ERROR" : undefined,
      );
      expect(erp.creates.length).toBeGreaterThan(0);
      expectIdenticalCreates(erp.creates.length);
      expect(erp.orders.size).toBe(1);
      const state = await stored(order.id);
      expect(["SUBMIT_ERROR", "SUBMITTING"]).toContain(state.status);
      expect(state.submissionKey).toBe(erp.creates[0]?.key);
      expect(state.submissionPayload).toBe(erp.creates[0]?.rawBody);
      expect(state.erpOrderNumber).toBeNull();
      expect(state.history.map(({ to }) => to)).not.toContain("SENT_TO_ERP");
    } finally {
      await independentDatabase.$executeRaw`DROP TRIGGER IF EXISTS f07_fail_acceptance ON "Order"`;
      await independentDatabase.$executeRaw`DROP FUNCTION f07_fail_acceptance()`;
    }
  });

  it.each([
    [
      "Parâmetros inválidos",
      "O ERP recusou os dados do pedido. Revise o cliente e os itens. Como orientação, o ERP aceita de 1 a 50 itens e quantidades inteiras de 1 a 9999 por item.",
    ],
    [
      "Produto indisponível. Diagnóstico interno: token=private-value",
      "Produto indisponível para este pedido.",
    ],
    [
      "Diagnóstico interno: token=private-value",
      "O ERP recusou o pedido. Revise o cliente, os produtos e as quantidades.",
    ],
  ])(
    "returns a safe, actionable detail for definitive ERP refusal %s",
    async (detail, expected) => {
      const order = await draft();
      erp.onCreate = () => erpProblem(422, detail);

      const response = await submit(order.id);
      expectProblem(response, 422, "ERP_REFUSED");
      expect(response.body.detail).toBe(expected);
      expect(erp.creates).toHaveLength(1);
      expect(erp.orders.size).toBe(0);
      expect(await stored(order.id)).toMatchObject({
        status: "DRAFT",
        submissionKey: null,
        submissionPayload: null,
      });
    },
  );

  it("AC14 and AC15 clear the key after an initial definitive 422 and generate a new key after editing", async () => {
    const order = await draft();
    erp.onCreate = () => erpProblem(422, REFUSAL);

    const refused = await submit(order.id);
    expectProblem(refused, 422);
    expect(refused.body.detail).toBe(REFUSAL);
    expect(erp.creates).toHaveLength(1);
    const original = erp.creates[0];
    expect(original?.key).toMatch(/\S/);
    expect(erp.orders.size).toBe(0);
    const reopened = await stored(order.id);
    expect(reopened).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
      submissionPayload: null,
      submissionStartedAt: null,
      erpOrderNumber: null,
    });
    expect(reopened.history).toEqual([
      expect.objectContaining({
        from: "DRAFT",
        to: "SUBMITTING",
        userId: seller.id,
        at: NOW,
      }),
      expect.objectContaining({
        from: "SUBMITTING",
        to: "DRAFT",
        userId: seller.id,
        at: NOW,
      }),
    ]);

    expect((await edit(order.id, 4)).status).toBe(200);
    erp.onCreate = (_attempt, accept) => accept();
    expectSent(await submit(order.id));
    expect(erp.creates).toHaveLength(2);
    const replacement = erp.creates[1];
    expect(replacement?.key).toMatch(/\S/);
    expect(replacement?.key).not.toBe(original?.key);
    expect(replacement?.body).toStrictEqual({
      cliente: CUSTOMER_CODE,
      itens: [{ produto: PRODUCT_CODE, quantidade: 4 }],
      referenciaPortal: String(order.id),
    });
    expect(erp.orders.size).toBe(1);
    expect((await stored(order.id)).submissionKey).toBe(replacement?.key);
  });

  it("reviews a price changed before a retry and then replays the original key and body", async () => {
    const order = await draft();
    erp.onCreate = () =>
      erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    expectIdenticalCreates(4);
    expect(erp.orders.size).toBe(0);
    const failed = await stored(order.id);

    erp.priceCents = NEW_PRICE;
    erp.onCreate = (_attempt, accept) => accept();
    const review = await submit(order.id, manager, independentApp);
    expectProblem(review, 409, "PRICE_CHANGED");
    expect(review.body).toMatchObject({ totalCents: 3_000 });
    expectIdenticalCreates(4);
    expect(await stored(order.id)).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: failed.submissionKey,
      submissionPayload: failed.submissionPayload,
      totalCents: 3_000,
      items: [expect.objectContaining({ unitPriceCents: NEW_PRICE })],
    });

    expectSent(
      await submit(order.id, manager, independentApp, { confirmPrices: true }),
    );
    expectIdenticalCreates(5);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toMatchObject({
      status: "SENT_TO_ERP",
      submissionKey: failed.submissionKey,
      erpOrderNumber: ERP_NUMBER,
    });
  });

  it("preserves the identity when an explicitly configured retry window expires", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    };
    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    const failed = await stored(order.id);
    const callCount = erp.calls.length;
    const retryApp = submissionApp(independentDatabase, {
      now: new Date(NOW.getTime() + 601_000),
    });

    expectProblem(
      await submit(order.id, manager, retryApp),
      409,
      "SUBMIT_ERROR",
    );
    expect(erp.calls).toHaveLength(callCount);
    expectIdenticalCreates(4);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toEqual(failed);
  });

  it("rechecks credit before a user retry and preserves the original identity when credit blocks it", async () => {
    const order = await draft();
    erp.onCreate = (_attempt, accept) => {
      accept();
      return erpProblem(503, "Resposta temporariamente indisponível.", {
        "Retry-After": "0",
      });
    };
    expectProblem(await submit(order.id), 502, "SUBMIT_ERROR");
    const failed = await stored(order.id);
    erp.openReceivableCents = 999_000;
    erp.onCreate = (_attempt, accept) => accept();

    expectProblem(
      await submit(order.id, manager, independentApp),
      422,
      "CREDIT_LIMIT_EXCEEDED",
    );
    expectIdenticalCreates(4);
    expect(erp.orders.size).toBe(1);
    expect(await stored(order.id)).toEqual(failed);
  });

  it("preserves both orders if definitive refusal would reopen a second editable draft", async () => {
    const initial = await draft();
    const upstream = gate();
    erp.onCreate = async () => {
      upstream.enter();
      await upstream.released;
      return erpProblem(422, REFUSAL);
    };
    const pending = start(submit(initial.id));
    let newDraftId = 0;
    try {
      await expectGate(upstream.entered, pending);
      const response = await asActor(
        request(independentApp).post("/orders"),
        seller,
      ).send({ customerCode: CUSTOMER_CODE });
      expect(response.status).toBe(201);
      newDraftId = response.body.id;
    } finally {
      upstream.release();
      await Promise.allSettled([pending]);
    }

    expectProblem(await pending, 422);
    const refused = await stored(initial.id);
    expect(refused).toMatchObject({
      status: "SUBMIT_ERROR",
      submissionKey: erp.creates[0]?.key,
    });
    expect(await stored(newDraftId)).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
    });
    expectProblem(await submit(initial.id), 409, "SUBMIT_ERROR");
    expect(erp.creates).toHaveLength(1);
    expect(erp.orders.size).toBe(0);
    expect(await stored(initial.id)).toEqual(refused);
  });
});

describe("F07 / RN-05 price review and F06 credit guard", () => {
  it("AC10 persists changed prices and does not bypass review on an unconfirmed repeat", async () => {
    const order = await draft();
    const review = await reviewPrices(order.id);
    expect(review.body).toMatchObject({ totalCents: 3_000 });
    expect(review.body.changes).toEqual([
      expect.objectContaining({
        productCode: PRODUCT_CODE,
        newUnitPriceCents: NEW_PRICE,
      }),
    ]);
    const repriced = await stored(order.id);
    expect(repriced).toMatchObject({
      status: "DRAFT",
      totalCents: 3_000,
      submissionKey: null,
      erpOrderNumber: null,
      items: [
        expect.objectContaining({
          unitPriceCents: NEW_PRICE,
          subtotalCents: 3_000,
        }),
      ],
      history: [],
    });

    expectProblem(await submit(order.id), 409, "PRICE_CHANGED");
    expectNoCreate();
    expect(await stored(order.id)).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
      history: [],
    });
  });

  it("AC11 rechecks prices, customer and receivables before a confirmed price can be sent", async () => {
    const order = await draft();
    const review = await reviewPrices(order.id);
    const preConfirmation = erp.calls.length;
    erp.openReceivableCents = 990_000;

    expectSent(await submit(order.id, seller, app, confirm(review)));
    expectCreate(order.id);
    const confirmedCalls = erp.calls.slice(preConfirmation);
    expect(confirmedCalls.at(-1)?.method).toBe("POST");
    expect(confirmedCalls.slice(0, -1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: "GET",
          path: `/v1/produtos/${PRODUCT_CODE}`,
        }),
        expect.objectContaining({
          method: "GET",
          path: `/v1/clientes/${CUSTOMER_CODE}`,
        }),
        expect.objectContaining({ method: "GET", path: "/v1/titulos" }),
      ]),
    );
    expect(await stored(order.id)).toMatchObject({
      totalCents: 3_000,
      status: "SENT_TO_ERP",
    });
    expect(
      await database.receivable.count({
        where: { customerCode: CUSTOMER_CODE, amountCents: 990_000 },
      }),
    ).toBe(1);
  });

  it("AC12 requires a new review when the ERP price changes again before confirmation", async () => {
    const order = await draft();
    const review = await reviewPrices(order.id);
    erp.priceCents = LATEST_PRICE;

    const changedAgain = await submit(order.id, seller, app, confirm(review));
    expectProblem(changedAgain, 409, "PRICE_CHANGED");
    expect(changedAgain.body).toMatchObject({ totalCents: 3_600 });
    expect(changedAgain.body.changes).toEqual([
      expect.objectContaining({
        productCode: PRODUCT_CODE,
        newUnitPriceCents: LATEST_PRICE,
      }),
    ]);
    expectNoCreate();
    expect(await stored(order.id)).toMatchObject({
      status: "DRAFT",
      totalCents: 3_600,
      submissionKey: null,
      items: [
        expect.objectContaining({
          unitPriceCents: LATEST_PRICE,
          subtotalCents: 3_600,
        }),
      ],
      history: [],
    });
  });

  it("accepts a boolean confirmation when the original review has never been superseded", async () => {
    const order = await draft();
    await reviewPrices(order.id);

    expectSent(await submit(order.id, seller, app, { confirmPrices: true }));
    expectCreate(order.id);
  });

  it("rejects an older review id but accepts a bare boolean for the latest prices", async () => {
    const order = await draft();
    const earlier = await reviewPrices(order.id);
    erp.priceCents = LATEST_PRICE;
    const latest = await submit(order.id);
    expectProblem(latest, 409, "PRICE_CHANGED");
    expect(latest.body.priceReviewId).toEqual(expect.any(String));
    expect(latest.body.priceReviewId).not.toBe(earlier.body.priceReviewId);

    const stale = await submit(
      order.id,
      seller,
      independentApp,
      confirm(earlier),
    );
    expectProblem(stale, 409, "PRICE_CHANGED");
    expect(stale.body.priceReviewId).toBe(latest.body.priceReviewId);
    expectNoCreate();
    expectSent(await submit(order.id, seller, app, { confirmPrices: true }));
    expectCreate(order.id);
  });

  it("accepts a bare boolean when a manager confirms a review issued to the seller", async () => {
    const order = await draft();
    await reviewPrices(order.id);

    expectProblem(await submit(order.id, manager), 409, "PRICE_CHANGED");
    expectSent(await submit(order.id, manager, app, { confirmPrices: true }));
    expectCreate(order.id);
  });

  it("AC13 stores the unit price and amounts applied by the ERP at acceptance", async () => {
    const order = await draft();
    erp.appliedPriceCents = 1_275;

    expectSent(await submit(order.id));
    expectCreate(order.id);
    expect(await stored(order.id)).toMatchObject({
      status: "SENT_TO_ERP",
      totalCents: 2_550,
      items: [
        expect.objectContaining({
          quantity: QUANTITY,
          unitPriceCents: 1_275,
          subtotalCents: 2_550,
        }),
      ],
    });
  });

  it.each([false, true])(
    "AC16 blocks on fresh credit (after price review: %s)",
    async (afterReview) => {
      const order = await draft();
      const submission = afterReview
        ? confirm(await reviewPrices(order.id))
        : {};
      const total = afterReview ? 3_000 : 2_000;
      const available = total - 100;
      erp.openReceivableCents = 1_000_000 - available;

      const response = await submit(order.id, seller, app, submission);
      expectProblem(response, 422, "CREDIT_LIMIT_EXCEEDED");
      expect(response.body).toMatchObject({
        reason: "CREDIT_LIMIT_EXCEEDED",
        availableLimitCents: available,
        totalCents: total,
        excessCents: 100,
      });
      expectNoCreate();
      expect(
        erp.calls
          .find(({ path }) => path === "/v1/titulos")
          ?.query.get("cliente"),
      ).toBe(CUSTOMER_CODE);
      expect(
        await database.receivable.count({
          where: {
            customerCode: CUSTOMER_CODE,
            amountCents: erp.openReceivableCents,
          },
        }),
      ).toBe(1);
      expect(await stored(order.id)).toMatchObject({
        status: "CREDIT_BLOCKED",
        totalCents: total,
        submissionKey: null,
        erpOrderNumber: null,
        history: [
          expect.objectContaining({
            from: "DRAFT",
            to: "CREDIT_BLOCKED",
            userId: seller.id,
            at: NOW,
          }),
        ],
      });
    },
  );

  /** An unpaid receivable loaded from the legacy spreadsheets (F11, RN-09). */
  function spreadsheetReceivable(amountCents: number) {
    return database.receivable.create({
      data: {
        number: 8_001,
        customerCode: CUSTOMER_CODE,
        installment: "1/1",
        amountCents,
        issuedAt: STORED_AT,
        dueAt: STORED_AT,
        status: "OVERDUE",
        source: "SPREADSHEET",
        legacyOrderNumber: 41_115,
      },
    });
  }

  it("F11 / RN-09 sends an order that fits the limit computed from ERP receivables only", async () => {
    await spreadsheetReceivable(1_000_000);
    const order = await draft();
    erp.openReceivableCents = 1_000_000 - 2_100;

    expectSent(await submit(order.id));
  });

  it("F11 / RN-09 still blocks an order above the limit computed from ERP receivables only", async () => {
    await spreadsheetReceivable(1_000_000);
    const order = await draft();
    erp.openReceivableCents = 1_000_000 - 1_900;

    const response = await submit(order.id);
    expectProblem(response, 422, "CREDIT_LIMIT_EXCEEDED");
    expect(response.body).toMatchObject({
      availableLimitCents: 1_900,
      totalCents: 2_000,
      excessCents: 100,
    });
    expectNoCreate();
    expect(await stored(order.id)).toMatchObject({ status: "CREDIT_BLOCKED" });
  });

  it.each([
    ["BLOQUEADO", "BLOCKED"],
    ["INATIVO", "INACTIVE"],
  ] as const)(
    "AC17 blocks a customer the ERP now reports as %s",
    async (upstream, local) => {
      const order = await draft();
      erp.customerStatus = upstream;

      expectProblem(await submit(order.id), 422, "CUSTOMER_NOT_ACTIVE");
      expectNoCreate();
      expect(await stored(order.id)).toMatchObject({
        status: "DRAFT",
        submissionKey: null,
        history: [],
      });
      expect(
        await database.customer.findUniqueOrThrow({
          where: { code: CUSTOMER_CODE },
        }),
      ).toMatchObject({ status: local });
    },
  );

  it("AC18 blocks before dispatch when the credit refresh exhausts its ERP retries", async () => {
    const order = await draft();
    erp.customerUnavailable = true;
    const before = await stored(order.id);

    const response = await submit(order.id);
    expectProblem(response, 422, "ERP_UNAVAILABLE");
    expect(response.body).toMatchObject({
      reason: "ERP_UNAVAILABLE",
      availableLimitCents: null,
      totalCents: 2_000,
      excessCents: null,
    });
    expectNoCreate();
    expect(
      erp.calls.filter(({ path }) => path === `/v1/clientes/${CUSTOMER_CODE}`),
    ).toHaveLength(4);
    expect(await stored(order.id)).toEqual(before);
  });

  it("AC18 does not create an order when the product lookup exhausts retries", async () => {
    const order = await draft();
    erp.productUnavailable = true;
    const before = await stored(order.id);

    const response = await submit(order.id);
    expectProblem(response, 422, "ERP_UNAVAILABLE");
    expect(response.body).toMatchObject({ reason: "ERP_UNAVAILABLE" });
    expectNoCreate();
    expect(
      erp.calls.filter(({ path }) => path === `/v1/produtos/${PRODUCT_CODE}`),
    ).toHaveLength(4);
    expect(await stored(order.id)).toEqual(before);
  });

  it("keeps a draft with an inactive ERP product editable and gives it no submission key", async () => {
    const order = await draft();
    erp.productActive = false;

    const refusal = await submit(order.id);
    expectProblem(refusal, 422);
    expectNoCreate();
    expect(await stored(order.id)).toMatchObject({
      status: "DRAFT",
      submissionKey: null,
      history: [],
    });
  });
});

describe("F07 / RN-08 submission access", () => {
  it("AC19 denies a seller whose customer is already outside their stored portfolio", async () => {
    const order = await draft();
    await database.customer.update({
      where: { code: CUSTOMER_CODE },
      data: { sellerCode: "V02" },
    });
    const before = await stored(order.id);

    expectProblem(await submit(order.id), 403);
    expectNoErpCalls();
    expect(await stored(order.id)).toEqual(before);
  });

  it("AC19 denies a seller when a fresh credit check discovers the portfolio move", async () => {
    const order = await draft();
    const before = await stored(order.id);
    erp.sellerCode = "V02";

    expectProblem(await submit(order.id), 403);
    expect(
      erp.calls.some(({ path }) => path === `/v1/clientes/${CUSTOMER_CODE}`),
    ).toBe(true);
    expectNoCreate();
    expect(await stored(order.id)).toEqual(before);
  });

  it("AC20 allows a manager outside the order owner's portfolio and records the manager as actor", async () => {
    const order = await draft();

    expectSent(await submit(order.id, manager));
    expectCreate(order.id);
    const accepted = await stored(order.id);
    expect(accepted.sellerUserId).toBe(seller.id);
    expect(accepted.history).toHaveLength(2);
    expect(accepted.history.map(({ userId }) => userId)).toEqual([
      manager.id,
      manager.id,
    ]);
  });

  it.each(["FINANCE", "ADMIN", "OTHER_SELLER"] as const)(
    "AC21 and ownership checks deny %s before contacting the ERP",
    async (principal) => {
      const order = await draft();
      const before = await stored(order.id);
      const actors = {
        FINANCE: finance,
        ADMIN: admin,
        OTHER_SELLER: otherSeller,
      };

      expectProblem(await submit(order.id, actors[principal]), 403);
      expectNoErpCalls();
      expect(await stored(order.id)).toEqual(before);
    },
  );

  it("requires a session, validates the id, and distinguishes a missing order from a missing route", async () => {
    const order = await draft();
    const before = await stored(order.id);
    expectProblem(
      await request(app).post(`/orders/${order.id}/submit`).send({}),
      401,
    );
    expectProblem(
      await asActor(request(app).post("/orders/invalid/submit"), seller).send(
        {},
      ),
      400,
    );
    const missing = await submit(order.id + 10_000);
    expectProblem(missing, 404);
    expect(missing.body.detail).not.toMatch(/^Route POST/);
    expectNoErpCalls();
    expect(await stored(order.id)).toEqual(before);
  });
});
