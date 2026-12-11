import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import type { OrderStatus } from "../../shared/database/generated/enums.js";
import { PrismaOrderTrackingRepository } from "./order-tracking.repository.js";
import { PrismaOrderRepository } from "./orders.repository.js";

const AT = new Date("2026-12-03T15:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let tracking: PrismaOrderTrackingRepository;
let orders: PrismaOrderRepository;
const users = { patricia: 0, rafael: 0, manager: 0 };
const seeded = { own: 0, byManager: 0, ownMovedAway: 0, foreign: 0 };

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

async function customer(code: string, legalName: string, sellerCode: string) {
  await db().customer.create({
    data: {
      code,
      legalName,
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode,
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status: "ACTIVE",
      erpUpdatedAt: AT,
    },
  });
}

async function user(
  name: string,
  role: "SELLER" | "MANAGER",
  sellerCode: string | null,
) {
  return (
    await db().user.create({
      data: {
        name,
        email: `${name.split(" ")[0]?.toLowerCase() ?? "user"}@f09-tracking.test`,
        passwordHash: "test-hash",
        role,
        sellerCode,
      },
    })
  ).id;
}

async function order(input: {
  customerCode: string;
  sellerUserId: number;
  createdAt: string;
  status?: OrderStatus;
  erpOrderNumber?: number;
}) {
  const createdAt = new Date(input.createdAt);
  return (
    await db().order.create({
      data: {
        customerCode: input.customerCode,
        sellerUserId: input.sellerUserId,
        status: input.status ?? "DRAFT",
        totalCents: 10_000,
        erpOrderNumber: input.erpOrderNumber ?? null,
        createdAt,
        updatedAt: createdAt,
        history: {
          create: {
            from: null,
            to: "DRAFT",
            userId: input.sellerUserId,
            at: createdAt,
          },
        },
      },
    })
  ).id;
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f09_tracking_test",
    process.env.F09_TRACKING_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  tracking = new PrismaOrderTrackingRepository(db());
  orders = new PrismaOrderRepository(db());

  users.patricia = await user("Patrícia Lins", "SELLER", "V01");
  users.rafael = await user("Rafael Souza", "SELLER", "V02");
  users.manager = await user("Marina Costa", "MANAGER", null);
  await customer("C-100", "Eletro Recife Ltda", "V01");
  await customer("C-200", "Construtora Boa Vista SA", "V01");
  await customer("C-300", "Materiais Olinda ME", "V02");

  seeded.own = await order({
    customerCode: "C-100",
    sellerUserId: users.patricia,
    createdAt: "2026-12-01T13:00:00Z",
    status: "SENT_TO_ERP",
    erpOrderNumber: 98_123,
  });
  seeded.byManager = await order({
    customerCode: "C-200",
    sellerUserId: users.manager,
    createdAt: "2026-12-02T13:00:00Z",
    status: "CREDIT_BLOCKED",
  });
  seeded.ownMovedAway = await order({
    customerCode: "C-300",
    sellerUserId: users.patricia,
    createdAt: "2026-11-30T13:00:00Z",
  });
  seeded.foreign = await order({
    customerCode: "C-300",
    sellerUserId: users.rafael,
    createdAt: "2026-12-03T10:00:00Z",
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

const ids = (rows: { id: number }[]) => rows.map((row) => row.id);

describe("F09 / US-009 / RN-08 order listing query", () => {
  it("returns a seller's creations and portfolio orders, newest first, with creator and customer", async () => {
    const rows = await tracking.listOrders({
      createdBy: users.patricia,
      portfolio: "V01",
    });

    expect(ids(rows)).toEqual([
      seeded.byManager,
      seeded.own,
      seeded.ownMovedAway,
    ]);
    expect(rows[1]).toEqual({
      id: seeded.own,
      customerCode: "C-100",
      customerName: "Eletro Recife Ltda",
      createdAt: new Date("2026-12-01T13:00:00Z"),
      totalCents: 10_000,
      status: "SENT_TO_ERP",
      erpOrderNumber: 98_123,
      source: "PORTAL",
      createdBy: { id: users.patricia, name: "Patrícia Lins" },
    });
  });

  it("returns only the creations when there is no portfolio", async () => {
    const rows = await tracking.listOrders({
      createdBy: users.manager,
      portfolio: null,
    });

    expect(ids(rows)).toEqual([seeded.byManager]);
  });

  it("matches q case-insensitively against legal name and code", async () => {
    const scope = { createdBy: users.patricia, portfolio: "V01" };

    expect(ids(await tracking.listOrders({ ...scope, q: "ELETRO" }))).toEqual([
      seeded.own,
    ]);
    expect(ids(await tracking.listOrders({ ...scope, q: "c-2" }))).toEqual([
      seeded.byManager,
    ]);
    expect(ids(await tracking.listOrders({ ...scope, q: "olinda" }))).toEqual([
      seeded.ownMovedAway,
    ]);
  });

  it("filters by status and customer code within the scope", async () => {
    const scope = { createdBy: users.patricia, portfolio: "V01" };

    expect(
      ids(await tracking.listOrders({ ...scope, status: "CREDIT_BLOCKED" })),
    ).toEqual([seeded.byManager]);
    expect(
      ids(await tracking.listOrders({ ...scope, customerCode: "C-300" })),
    ).toEqual([seeded.ownMovedAway]);
  });

  it("breaks creation-time ties by the highest id first", async () => {
    await customer("C-TIE", "Tie Breaker Ltda", "V09");
    const tieLow = await order({
      customerCode: "C-TIE",
      sellerUserId: users.rafael,
      createdAt: "2026-12-03T12:00:00Z",
    });
    const tieHigh = await order({
      customerCode: "C-TIE",
      sellerUserId: users.rafael,
      createdAt: "2026-12-03T12:00:00Z",
      status: "SENT_TO_ERP",
    });

    const rows = await tracking.listOrders({
      createdBy: users.rafael,
      portfolio: "V09",
      customerCode: "C-TIE",
    });

    expect(ids(rows)).toEqual([tieHigh, tieLow]);
  });
});

describe("F09 / US-009 / RN-12 order ownership and history queries", () => {
  it("finds who created the order and its customer's portfolio", async () => {
    expect(await tracking.findOwnership(seeded.byManager)).toEqual({
      sellerUserId: users.manager,
      customerSellerCode: "V01",
    });
    expect(await tracking.findOwnership(999_999)).toBeNull();
  });

  it("reads the history oldest first with user names, ties by write order, and null users", async () => {
    const tied = new Date("2026-12-01T14:00:00Z");
    await db().orderStatusHistory.createMany({
      data: [
        {
          orderId: seeded.own,
          from: "DRAFT",
          to: "SUBMITTING",
          userId: users.patricia,
          at: tied,
        },
        {
          orderId: seeded.own,
          from: "SUBMITTING",
          to: "SENT_TO_ERP",
          userId: null,
          at: tied,
          note: "ERP accepted.",
        },
      ],
    });

    const entries = await tracking.readHistory(seeded.own);

    expect(entries).toEqual([
      {
        from: null,
        to: "DRAFT",
        at: new Date("2026-12-01T13:00:00Z"),
        user: { id: users.patricia, name: "Patrícia Lins" },
        note: null,
      },
      {
        from: "DRAFT",
        to: "SUBMITTING",
        at: tied,
        user: { id: users.patricia, name: "Patrícia Lins" },
        note: null,
      },
      {
        from: "SUBMITTING",
        to: "SENT_TO_ERP",
        at: tied,
        user: null,
        note: "ERP accepted.",
      },
    ]);
  });
});

describe("F09 / US-009 order detail facts", () => {
  it("reads the customer name, source, ERP number, creation time, and creator with the order", async () => {
    const view = await orders.readOrder(seeded.own);

    expect(view?.tracking).toEqual({
      customerName: "Eletro Recife Ltda",
      source: "PORTAL",
      erpOrderNumber: 98_123,
      createdAt: new Date("2026-12-01T13:00:00Z"),
      createdBy: { id: users.patricia, name: "Patrícia Lins" },
      forwardJustification: null,
      refusalReason: null,
    });
  });
});

// Task #36 (F10, US-010, PRD §4.2): every order for the manager and finance,
// the seller filter, and the sellers that have orders.
describe("Task #36 the team listing query", () => {
  const seededIds = () =>
    new Set([
      seeded.own,
      seeded.byManager,
      seeded.ownMovedAway,
      seeded.foreign,
    ]);

  it("returns every seller's orders, newest first, for the all scope", async () => {
    const rows = await tracking.listOrders({ all: true });

    expect(ids(rows).filter((id) => seededIds().has(id))).toEqual([
      seeded.foreign,
      seeded.byManager,
      seeded.own,
      seeded.ownMovedAway,
    ]);
    const times = rows.map((row) => row.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("filters by seller, alone and combined with customer and status", async () => {
    expect(
      ids(
        await tracking.listOrders({
          all: true,
          sellerUserId: users.patricia,
        }),
      ),
    ).toEqual([seeded.own, seeded.ownMovedAway]);
    expect(
      ids(
        await tracking.listOrders({
          all: true,
          sellerUserId: users.patricia,
          customerCode: "C-300",
        }),
      ),
    ).toEqual([seeded.ownMovedAway]);
    expect(
      ids(
        await tracking.listOrders({
          all: true,
          sellerUserId: users.patricia,
          status: "SENT_TO_ERP",
        }),
      ),
    ).toEqual([seeded.own]);
  });

  it("lists the users who created orders, by name, without those who created none", async () => {
    const idle = await user("Zélia Nunes", "SELLER", "V07");

    const sellers = await tracking.listSellers();

    expect(sellers.map((seller) => seller.name)).toEqual([
      "Marina Costa",
      "Patrícia Lins",
      "Rafael Souza",
    ]);
    expect(sellers).toContainEqual({
      id: users.patricia,
      name: "Patrícia Lins",
    });
    expect(sellers.map((seller) => seller.id)).not.toContain(idle);
  });
});
