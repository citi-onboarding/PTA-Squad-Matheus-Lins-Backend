import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate, startPostgres } from "../../../tests/support/postgres.js";
import type { TestPostgres } from "../../../tests/support/postgres.js";
import { createDatabase } from "../../shared/database/create-database.js";
import type { Database } from "../../shared/database/create-database.js";
import { PrismaOrderRepository } from "./orders.repository.js";

const AT = new Date("2026-11-30T15:00:00.000Z");

let postgres: TestPostgres | undefined;
let database: Database | undefined;
let repository: PrismaOrderRepository;
let sellerId = 0;

function db(): Database {
  if (!database)
    throw new Error("The integration database was not initialized");
  return database;
}

async function customer(code: string) {
  await db().customer.create({
    data: {
      code,
      legalName: `Customer ${code}`,
      cnpj: "23775684000107",
      city: "Recife",
      state: "PE",
      segment: "Construction",
      creditLimitCents: 1_000_000,
      sellerCode: "V01",
      registeredAt: new Date("2021-12-20T03:00:00.000Z"),
      status: "ACTIVE",
      erpUpdatedAt: AT,
    },
  });
}

beforeAll(async () => {
  postgres = await startPostgres(
    "f05_draft_test",
    process.env.F05_DRAFT_TEST_DATABASE_URL,
  );
  migrate(postgres.url);
  database = createDatabase(postgres.url);
  repository = new PrismaOrderRepository(db());
  sellerId = (
    await db().user.create({
      data: {
        name: "Seller",
        email: "seller@f05-draft.test",
        passwordHash: "test-hash",
        role: "SELLER",
        sellerCode: "V01",
      },
    })
  ).id;
  await db().product.createMany({
    data: [
      {
        code: "P001",
        description: "Cable",
        category: "Cables",
        unit: "RL",
        listPriceCents: 12_345,
        active: true,
        erpUpdatedAt: AT,
      },
      {
        code: "P002",
        description: "Switch",
        category: "Switches",
        unit: "UN",
        listPriceCents: 100_000,
        active: true,
        erpUpdatedAt: AT,
      },
    ],
  });
});

afterAll(async () => {
  await database?.$disconnect();
  await postgres?.stop();
});

describe("F05 / US-005 order draft repository", () => {
  it("creates a draft with a history entry and reuses it on the next call", async () => {
    await customer("D-REUSE");

    const first = await repository.createDraft({
      customerCode: "D-REUSE",
      userId: sellerId,
      at: AT,
    });
    const second = await repository.createDraft({
      customerCode: "D-REUSE",
      userId: sellerId,
      at: AT,
    });

    expect(first.created).toBe(true);
    expect(second).toEqual({ orderId: first.orderId, created: false });
    const order = await db().order.findUniqueOrThrow({
      where: { id: first.orderId },
      include: { history: true },
    });
    expect(order).toMatchObject({
      status: "DRAFT",
      sellerUserId: sellerId,
      totalCents: 0,
    });
    expect(order.history).toEqual([
      expect.objectContaining({
        from: null,
        to: "DRAFT",
        userId: sellerId,
        at: AT,
      }),
    ]);
  });

  it("creates exactly one draft for two simultaneous calls", async () => {
    await customer("D-RACE");

    const results = await Promise.all([
      repository.createDraft({
        customerCode: "D-RACE",
        userId: sellerId,
        at: AT,
      }),
      repository.createDraft({
        customerCode: "D-RACE",
        userId: sellerId,
        at: AT,
      }),
    ]);

    expect(results.map((r) => r.created).sort()).toEqual([false, true]);
    expect(await db().order.count({ where: { customerCode: "D-RACE" } })).toBe(
      1,
    );
  });

  it("saves, replaces, and deletes lines and recomputes the total and updatedAt", async () => {
    await customer("D-LINES");
    const { orderId } = await repository.createDraft({
      customerCode: "D-LINES",
      userId: sellerId,
      at: AT,
    });
    const later = new Date("2026-11-30T16:00:00.000Z");

    await repository.editOrder(orderId, async (snapshot) => {
      await snapshot.saveLine({
        productCode: "P001",
        quantity: 2,
        unitPriceCents: 12_345,
      });
      await snapshot.saveLine({
        productCode: "P002",
        quantity: 1,
        unitPriceCents: 100_000,
      });
      await snapshot.finish({ userId: sellerId, at: later, reopen: false });
    });
    await repository.editOrder(orderId, async (snapshot) => {
      expect(snapshot.lines).toHaveLength(2);
      await snapshot.saveLine({
        productCode: "P001",
        quantity: 5,
        unitPriceCents: 12_345,
      });
      await snapshot.deleteLine("P002");
      await snapshot.finish({ userId: sellerId, at: later, reopen: false });
    });

    const view = await repository.readOrder(orderId);
    expect(view?.lines).toEqual([
      {
        productCode: "P001",
        description: "Cable",
        unit: "RL",
        quantity: 5,
        unitPriceCents: 12_345,
        subtotalCents: 61_725,
        documentId: null,
      },
    ]);
    expect(view?.order).toMatchObject({ totalCents: 61_725, updatedAt: later });
  });

  it("returns a CREDIT_BLOCKED order to DRAFT with a history entry when reopened", async () => {
    await customer("D-REOPEN");
    const order = await db().order.create({
      data: {
        customerCode: "D-REOPEN",
        sellerUserId: sellerId,
        status: "CREDIT_BLOCKED",
      },
    });

    await repository.editOrder(order.id, (snapshot) =>
      snapshot.finish({ userId: sellerId, at: AT, reopen: true }),
    );

    const stored = await db().order.findUniqueOrThrow({
      where: { id: order.id },
      include: { history: true },
    });
    expect(stored.status).toBe("DRAFT");
    expect(stored.history).toEqual([
      expect.objectContaining({
        from: "CREDIT_BLOCKED",
        to: "DRAFT",
        userId: sellerId,
        at: AT,
      }),
    ]);
  });

  it("reads the customer and only its OPEN and OVERDUE ERP receivables", async () => {
    await customer("D-READ");
    await db().receivable.createMany({
      data: [
        {
          number: 91,
          customerCode: "D-READ",
          installment: "1/3",
          amountCents: 500_000,
          issuedAt: AT,
          dueAt: AT,
          status: "OPEN",
        },
        {
          number: 92,
          customerCode: "D-READ",
          installment: "2/3",
          amountCents: 250_000,
          issuedAt: AT,
          dueAt: AT,
          status: "OVERDUE",
        },
        {
          number: 93,
          customerCode: "D-READ",
          installment: "3/3",
          amountCents: 100_000,
          issuedAt: AT,
          dueAt: AT,
          paidAt: AT,
          status: "PAID",
        },
      ],
    });
    const { orderId } = await repository.createDraft({
      customerCode: "D-READ",
      userId: sellerId,
      at: AT,
    });

    const view = await repository.readOrder(orderId);

    expect(view?.customer).toEqual({
      code: "D-READ",
      status: "ACTIVE",
      sellerCode: "V01",
      creditLimitCents: 1_000_000,
    });
    expect(view?.unpaidReceivables.map((r) => r.number).sort()).toEqual([
      91, 92,
    ]);
    expect(await repository.findCustomer("D-READ")).toMatchObject({
      code: "D-READ",
    });
    expect(await repository.findCustomer("D-NONE")).toBeNull();
  });

  it("reuses a CREDIT_BLOCKED order instead of creating a second draft", async () => {
    await customer("D-BLOCKED");
    const blocked = await db().order.create({
      data: {
        customerCode: "D-BLOCKED",
        sellerUserId: sellerId,
        status: "CREDIT_BLOCKED",
      },
    });

    await expect(
      repository.createDraft({
        customerCode: "D-BLOCKED",
        userId: sellerId,
        at: AT,
      }),
    ).resolves.toEqual({ orderId: blocked.id, created: false });
    expect(
      await db().order.count({ where: { customerCode: "D-BLOCKED" } }),
    ).toBe(1);
  });

  it("returns null for a missing order", async () => {
    expect(await repository.readOrder(999_999)).toBeNull();
    expect(
      await repository.editOrder(999_999, () => Promise.resolve("edited")),
    ).toBeNull();
  });
});
