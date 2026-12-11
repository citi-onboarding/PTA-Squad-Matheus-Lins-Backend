import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "./create-database.js";
import type { Database } from "./create-database.js";

let postgres: TestPostgres | undefined;
let pool: Pool | undefined;
let database: Database | undefined;

const fieldsByModel = {
  Order: [
    "id:int4",
    "customerCode:text",
    "sellerUserId:int4",
    "status:OrderStatus",
    "source:OrderSource",
    "totalCents:int4",
    "erpOrderNumber:int4?",
    "submissionKey:text?",
    "submissionPayload:text?",
    "submissionStartedAt:timestamp?",
    "submissionRefused:bool",
    "draftRevision:int4",
    "priceReview:jsonb?",
    // F08 finance approval: the forward justification and the finance decision.
    "forwardJustification:text?",
    "refusalReason:text?",
    "financeDecisionByUserId:int4?",
    "financeDecisionAt:timestamp?",
    "createdAt:timestamp",
    "updatedAt:timestamp",
  ],
  OrderItem: [
    "id:int4",
    "orderId:int4",
    "productCode:text",
    "quantity:int4",
    "unitPriceCents:int4",
    "subtotalCents:int4",
    // F19 #18: the triage document that brought the product into the order.
    "documentId:int4?",
  ],
  OrderStatusHistory: [
    "id:int4",
    "orderId:int4",
    "from:OrderStatus?",
    "to:OrderStatus",
    "userId:int4?",
    "note:text?",
    "at:timestamp",
  ],
};

const valuesByEnum = {
  OrderStatus: [
    "DRAFT",
    "CREDIT_BLOCKED",
    "SUBMITTING",
    "SENT_TO_ERP",
    "SUBMIT_ERROR",
    "AWAITING_FINANCE",
    "APPROVED",
    "REJECTED",
    // F08 order cancellation (RN-12).
    "CANCELLED",
  ],
  OrderSource: ["PORTAL", "PDF"],
};

function testDatabase(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

function catalog(): Pool {
  if (!pool) throw new Error("The integration database was not initialized");
  return pool;
}

let sequence = 0;

/** Stores a customer, a seller account, and a product with unique keys. */
async function references() {
  sequence += 1;
  const client = testDatabase();
  const customer = await client.customer.create({
    data: {
      code: `C-ORDER-${sequence}`,
      legalName: "Order Customer",
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 5_000_000,
      sellerCode: "V01",
      registeredAt: new Date("2021-12-20T00:00:00-03:00"),
      status: "ACTIVE",
      erpUpdatedAt: new Date("2026-11-05T09:00:00-03:00"),
    },
  });
  const seller = await client.user.create({
    data: {
      name: "Order Seller",
      email: `seller-${sequence}@order.test`,
      passwordHash: "test-hash",
      role: "SELLER",
      sellerCode: "V01",
    },
  });
  const product = await client.product.create({
    data: {
      code: `P-ORDER-${sequence}`,
      description: "Order Product",
      category: "Cables",
      unit: "UN",
      listPriceCents: 1_990,
      active: true,
      erpUpdatedAt: new Date("2026-11-10T09:00:00-03:00"),
    },
  });
  return { customer, seller, product };
}

/** Stores another product with a unique code. */
async function anotherProduct() {
  sequence += 1;
  return testDatabase().product.create({
    data: {
      code: `P-ORDER-${sequence}`,
      description: "Another Order Product",
      category: "Cables",
      unit: "UN",
      listPriceCents: 2_500,
      active: true,
      erpUpdatedAt: new Date("2026-11-10T09:00:00-03:00"),
    },
  });
}

async function draftOrder(
  data: { submissionKey?: string; erpOrderNumber?: number } = {},
) {
  const { customer, seller, product } = await references();
  const order = await testDatabase().order.create({
    data: { customerCode: customer.code, sellerUserId: seller.id, ...data },
  });
  return { order, customer, seller, product };
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f05_test",
    process.env.ORDER_MODEL_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  pool = new Pool({ connectionString: postgres.url });
  database = createDatabase(postgres.url);
});

afterAll(async () => {
  await database?.$disconnect();
  await pool?.end();
  await postgres?.stop();
});

describe("F05 / US-005 order data model", () => {
  it.each(Object.entries(fieldsByModel))(
    "deploys the %s model with its field types and nullability",
    async (name, fields) => {
      const { rows } = await catalog().query<{ field: string }>(
        `SELECT column_name || ':' || udt_name ||
                CASE WHEN is_nullable = 'YES' THEN '?' ELSE '' END AS field
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1`,
        [name],
      );

      expect(
        rows.map(({ field }) => field).sort(),
        `Deployed fields for ${name}`,
      ).toEqual([...fields].sort());
    },
  );

  it.each(Object.entries(valuesByEnum))(
    "deploys the %s enum",
    async (name, values) => {
      const { rows } = await catalog().query<{ label: string }>(
        `SELECT e.enumlabel AS label
           FROM pg_enum e
           JOIN pg_type t ON t.oid = e.enumtypid
           JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public' AND t.typname = $1`,
        [name],
      );

      expect(rows.map(({ label }) => label).sort()).toEqual([...values].sort());
    },
  );

  it.each([
    ["Order", "customerCode"],
    ["Order", "sellerUserId"],
    ["OrderStatusHistory", "orderId"],
  ])(
    "indexes %s.%s for portfolio and history lookups",
    async (table, column) => {
      const { rows } = await catalog().query<{ indexed: boolean }>(
        `SELECT EXISTS (
         SELECT 1 FROM pg_index i
         JOIN pg_class t ON t.oid = i.indrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
         WHERE n.nspname = 'public' AND t.relname = $1 AND a.attname = $2
           AND i.indisvalid AND i.indpred IS NULL AND i.indnkeyatts = 1
       ) AS indexed`,
        [table, column],
      );

      expect(rows).toEqual([{ indexed: true }]);
    },
  );

  it("restricts deletion on every order foreign key (RN-12)", async () => {
    const { rows } = await catalog().query<{
      table: string;
      column: string;
      onDelete: string;
    }>(
      `SELECT t.relname AS table, a.attname AS column,
              c.confdeltype AS "onDelete"
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f'
          AND t.relname IN ('Order', 'OrderItem', 'OrderStatusHistory')
        ORDER BY 1, 2`,
    );

    expect(rows).toEqual([
      { table: "Order", column: "customerCode", onDelete: "r" },
      { table: "Order", column: "financeDecisionByUserId", onDelete: "r" },
      { table: "Order", column: "sellerUserId", onDelete: "r" },
      { table: "OrderItem", column: "documentId", onDelete: "n" },
      { table: "OrderItem", column: "orderId", onDelete: "r" },
      { table: "OrderItem", column: "productCode", onDelete: "r" },
      { table: "OrderStatusHistory", column: "orderId", onDelete: "r" },
      { table: "OrderStatusHistory", column: "userId", onDelete: "r" },
    ]);
  });

  it("stores a new order with its defaults", async () => {
    const { order, customer, seller } = await draftOrder();

    expect(order).toEqual({
      id: expect.any(Number),
      customerCode: customer.code,
      sellerUserId: seller.id,
      status: "DRAFT",
      source: "PORTAL",
      totalCents: 0,
      erpOrderNumber: null,
      submissionKey: null,
      submissionPayload: null,
      submissionStartedAt: null,
      submissionRefused: false,
      draftRevision: 0,
      priceReview: null,
      forwardJustification: null,
      refusalReason: null,
      financeDecisionByUserId: null,
      financeDecisionAt: null,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
  });

  it("refreshes the update timestamp and keeps the creation timestamp", async () => {
    const { order } = await draftOrder();

    const updated = await testDatabase().order.update({
      where: { id: order.id },
      data: { totalCents: 1_990 },
    });

    expect(updated.createdAt).toEqual(order.createdAt);
    expect(updated.updatedAt.getTime()).toBeGreaterThan(
      order.updatedAt.getTime(),
    );
  });

  it("rejects an order for an unknown customer or seller", async () => {
    const { customer, seller } = await references();
    const orders = testDatabase().order;

    await expect(
      orders.create({
        data: { customerCode: "C-UNKNOWN", sellerUserId: seller.id },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      orders.create({
        data: { customerCode: customer.code, sellerUserId: 999_999 },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("rejects a repeated submission key and keeps the original order (RN-07)", async () => {
    const { order, customer, seller } = await draftOrder({
      submissionKey: "key-repeated",
    });

    await expect(
      testDatabase().order.create({
        data: {
          customerCode: customer.code,
          sellerUserId: seller.id,
          submissionKey: "key-repeated",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await testDatabase().order.findUniqueOrThrow({
        where: { submissionKey: "key-repeated" },
      }),
    ).toEqual(order);
  });

  it("rejects a repeated ERP order number and keeps the original order (RN-07)", async () => {
    const { order, customer, seller } = await draftOrder({
      erpOrderNumber: 4_501,
    });

    await expect(
      testDatabase().order.create({
        data: {
          customerCode: customer.code,
          sellerUserId: seller.id,
          erpOrderNumber: 4_501,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await testDatabase().order.findUniqueOrThrow({
        where: { erpOrderNumber: 4_501 },
      }),
    ).toEqual(order);
  });

  it("stores many orders without a submission key or ERP order number", async () => {
    const { customer, seller } = await references();
    const data = { customerCode: customer.code, sellerUserId: seller.id };

    await testDatabase().order.create({ data });
    await testDatabase().order.create({ data });

    expect(
      await testDatabase().order.count({
        where: { customerCode: customer.code },
      }),
    ).toBe(2);
  });

  it("stores items of an order with their quantity and prices", async () => {
    const { order, product } = await draftOrder();
    const second = await anotherProduct();
    const items = testDatabase().orderItem;

    await items.create({
      data: {
        orderId: order.id,
        productCode: product.code,
        quantity: 3,
        unitPriceCents: 1_990,
        subtotalCents: 5_970,
      },
    });
    await items.create({
      data: {
        orderId: order.id,
        productCode: second.code,
        quantity: 1,
        unitPriceCents: 2_500,
        subtotalCents: 2_500,
      },
    });

    const stored = await testDatabase().order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: { orderBy: { productCode: "asc" } } },
    });
    expect(stored.items).toEqual([
      {
        id: expect.any(Number),
        orderId: order.id,
        productCode: product.code,
        quantity: 3,
        unitPriceCents: 1_990,
        subtotalCents: 5_970,
        documentId: null,
      },
      {
        id: expect.any(Number),
        orderId: order.id,
        productCode: second.code,
        quantity: 1,
        unitPriceCents: 2_500,
        subtotalCents: 2_500,
        documentId: null,
      },
    ]);
  });

  it("rejects a second line for the same product in one order (RN-06)", async () => {
    const { order, product } = await draftOrder();
    const items = testDatabase().orderItem;
    const line = {
      orderId: order.id,
      productCode: product.code,
      quantity: 1,
      unitPriceCents: 1_990,
      subtotalCents: 1_990,
    };
    const original = await items.create({ data: line });

    await expect(
      items.create({ data: { ...line, quantity: 2, subtotalCents: 3_980 } }),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(await items.findMany({ where: { orderId: order.id } })).toEqual([
      original,
    ]);
  });

  it("allows the same product in different orders", async () => {
    const first = await draftOrder();
    const second = await testDatabase().order.create({
      data: {
        customerCode: first.customer.code,
        sellerUserId: first.seller.id,
      },
    });
    const items = testDatabase().orderItem;
    const line = {
      productCode: first.product.code,
      quantity: 1,
      unitPriceCents: 1_990,
      subtotalCents: 1_990,
    };

    await items.create({ data: { ...line, orderId: first.order.id } });
    await items.create({ data: { ...line, orderId: second.id } });

    expect(
      await items.count({ where: { productCode: first.product.code } }),
    ).toBe(2);
  });

  it("keeps the item price when the product price changes (RN-05)", async () => {
    const { order, product } = await draftOrder();
    const item = await testDatabase().orderItem.create({
      data: {
        orderId: order.id,
        productCode: product.code,
        quantity: 2,
        unitPriceCents: 1_990,
        subtotalCents: 3_980,
      },
    });

    await testDatabase().product.update({
      where: { code: product.code },
      data: { listPriceCents: 2_490 },
    });

    expect(
      await testDatabase().orderItem.findUniqueOrThrow({
        where: { id: item.id },
      }),
    ).toMatchObject({ unitPriceCents: 1_990, subtotalCents: 3_980 });
  });

  it("rejects an item for an unknown product", async () => {
    const { order } = await draftOrder();

    await expect(
      testDatabase().orderItem.create({
        data: {
          orderId: order.id,
          productCode: "P-UNKNOWN",
          quantity: 1,
          unitPriceCents: 100,
          subtotalCents: 100,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("records a status change made by a user (RN-12)", async () => {
    const { order, seller } = await draftOrder();
    const before = new Date();

    const entry = await testDatabase().orderStatusHistory.create({
      data: {
        orderId: order.id,
        from: "DRAFT",
        to: "SUBMITTING",
        userId: seller.id,
      },
    });

    expect(entry).toEqual({
      id: expect.any(Number),
      orderId: order.id,
      from: "DRAFT",
      to: "SUBMITTING",
      userId: seller.id,
      note: null,
      at: expect.any(Date),
    });
    expect(entry.at.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1_000);
  });

  it("records a status change made by the system, with a note (RN-12)", async () => {
    const { order } = await draftOrder();

    const entry = await testDatabase().orderStatusHistory.create({
      data: {
        orderId: order.id,
        from: "SUBMITTING",
        to: "SUBMIT_ERROR",
        note: "ERP unavailable",
      },
    });

    expect(entry).toMatchObject({
      userId: null,
      note: "ERP unavailable",
      at: expect.any(Date),
    });
  });

  it("records the creation of an order without a previous status (RN-12)", async () => {
    const { order, seller } = await draftOrder();

    const entry = await testDatabase().orderStatusHistory.create({
      data: { orderId: order.id, to: "DRAFT", userId: seller.id },
    });

    expect(entry).toMatchObject({ from: null, to: "DRAFT" });
  });

  it("refuses to delete an order with items or history and keeps them (RN-12)", async () => {
    const withItem = await draftOrder();
    const withHistory = await draftOrder();
    await testDatabase().orderItem.create({
      data: {
        orderId: withItem.order.id,
        productCode: withItem.product.code,
        quantity: 1,
        unitPriceCents: 1_990,
        subtotalCents: 1_990,
      },
    });
    await testDatabase().orderStatusHistory.create({
      data: { orderId: withHistory.order.id, to: "DRAFT" },
    });

    await expect(
      testDatabase().order.delete({ where: { id: withItem.order.id } }),
    ).rejects.toThrow();
    await expect(
      testDatabase().order.delete({ where: { id: withHistory.order.id } }),
    ).rejects.toThrow();

    expect(
      await testDatabase().orderItem.count({
        where: { orderId: withItem.order.id },
      }),
    ).toBe(1);
    expect(
      await testDatabase().orderStatusHistory.count({
        where: { orderId: withHistory.order.id },
      }),
    ).toBe(1);
  });

  it("refuses to delete a customer, product, or user referenced by an order (RN-12)", async () => {
    const { order, customer, seller, product } = await draftOrder();
    await testDatabase().orderItem.create({
      data: {
        orderId: order.id,
        productCode: product.code,
        quantity: 1,
        unitPriceCents: 1_990,
        subtotalCents: 1_990,
      },
    });
    const historian = await testDatabase().user.create({
      data: {
        name: "History Author",
        email: `author-${order.id}@order.test`,
        passwordHash: "test-hash",
        role: "FINANCE",
      },
    });
    await testDatabase().orderStatusHistory.create({
      data: { orderId: order.id, to: "DRAFT", userId: historian.id },
    });
    const client = testDatabase();

    await expect(
      client.customer.delete({ where: { code: customer.code } }),
    ).rejects.toThrow();
    await expect(
      client.product.delete({ where: { code: product.code } }),
    ).rejects.toThrow();
    await expect(
      client.user.delete({ where: { id: seller.id } }),
    ).rejects.toThrow();
    await expect(
      client.user.delete({ where: { id: historian.id } }),
    ).rejects.toThrow();

    expect(
      await testDatabase().orderStatusHistory.findFirstOrThrow({
        where: { orderId: order.id },
      }),
    ).toMatchObject({ userId: historian.id });
  });
});
