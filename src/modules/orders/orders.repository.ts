import { creditReceivableFilter } from "../../shared/customer-credit.js";
import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type {
  CustomerStatus,
  OrderSource,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import { subtotalOf } from "./order-draft.rules.js";
import type { DraftLine } from "./order-draft.rules.js";

export interface CustomerForOrder {
  code: string;
  status: CustomerStatus;
  sellerCode: string;
  creditLimitCents: number;
}

export interface ProductForOrder {
  code: string;
  description: string;
  unit: string;
  listPriceCents: number;
  active: boolean;
}

export interface OrderHeader {
  id: number;
  customerCode: string;
  sellerUserId: number;
  status: OrderStatus;
  totalCents: number;
  updatedAt: Date;
}

export interface OrderLineView extends DraftLine {
  description: string;
  unit: string;
  subtotalCents: number;
  /** The triage document that brought the product, or null (F19 #18). */
  documentId: number | null;
}

/** Who created the order, and where it came from (F09). */
export interface OrderTrackingFacts {
  customerName: string;
  source: OrderSource;
  erpOrderNumber: number | null;
  createdAt: Date;
  createdBy: { id: number; name: string };
  /** F08: why the order went to finance, and why finance refused it. */
  forwardJustification: string | null;
  refusalReason: string | null;
}

/** Everything the order detail needs, read at one point in time. */
export interface OrderView {
  order: OrderHeader;
  customer: CustomerForOrder;
  lines: OrderLineView[];
  unpaidReceivables: CreditReceivable[];
  tracking: OrderTrackingFacts;
}

/** One locked order being edited inside a transaction. */
export interface OrderEditSnapshot {
  order: OrderHeader;
  customer: CustomerForOrder;
  lines: DraftLine[];
  findProduct(code: string): Promise<ProductForOrder | null>;
  /**
   * Inserts or replaces the line of `line.productCode`, with its subtotal. A
   * new line records `documentId`, the PDF that brought it (F19 #18); an
   * existing line keeps its origin.
   */
  saveLine(line: DraftLine, documentId?: number): Promise<void>;
  deleteLine(productCode: string): Promise<void>;
  /**
   * Recomputes the total from the stored lines and sets `updatedAt`. With
   * `reopen`, moves a CREDIT_BLOCKED order to DRAFT and records it (RN-12).
   */
  finish(change: { userId: number; at: Date; reopen: boolean }): Promise<void>;
  /**
   * Task #38 (RN-12): moves the order to CANCELLED and records the change with
   * the user and the optional reason as note.
   */
  cancel(change: {
    userId: number;
    at: Date;
    note: string | null;
  }): Promise<void>;
}

export interface OrderRepository {
  findCustomer(code: string): Promise<CustomerForOrder | null>;
  /**
   * Returns the user's DRAFT for the customer, or creates one with its history
   * entry. Serialized per user and customer, so a double click creates one.
   */
  createDraft(input: {
    customerCode: string;
    userId: number;
    at: Date;
  }): Promise<{ orderId: number; created: boolean }>;
  readOrder(orderId: number): Promise<OrderView | null>;
  /** Runs `edit` with the order locked; `null` when the order does not exist. */
  editOrder<T>(
    orderId: number,
    edit: (snapshot: OrderEditSnapshot) => Promise<T>,
  ): Promise<T | null>;
  /**
   * In one transaction (F19 #18): marks the document confirmed only if it was
   * not, finds the user's editable draft for the customer or creates one with
   * `source` PDF, links the document to it, and runs `edit` on it locked. A
   * rule broken in `edit` rolls everything back. `null`, with nothing
   * changed, when the document was already confirmed (PM, 2026-12-08).
   */
  draftForDocument<T>(
    input: {
      customerCode: string;
      userId: number;
      documentId: number;
      at: Date;
    },
    edit: (snapshot: OrderEditSnapshot, created: boolean) => Promise<T>,
  ): Promise<T | null>;
}

const customerFields = {
  code: true,
  status: true,
  sellerCode: true,
  creditLimitCents: true,
} as const;

const headerFields = {
  id: true,
  customerCode: true,
  sellerUserId: true,
  status: true,
  totalCents: true,
  updatedAt: true,
} as const;

export const lineFields = {
  productCode: true,
  quantity: true,
  unitPriceCents: true,
} as const;

export const unpaidReceivables = {
  where: creditReceivableFilter,
  select: {
    number: true,
    installment: true,
    amountCents: true,
    dueAt: true,
    status: true,
  },
} satisfies Prisma.ReceivableFindManyArgs;

export interface DraftOwner {
  sellerUserId: number;
  customerCode: string;
}

/** Serialize operations that can introduce an editable draft for this owner. */
export async function lockDraftOwner(
  tx: Prisma.TransactionClient,
  { sellerUserId, customerCode }: DraftOwner,
): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${sellerUserId}::int4, hashtext(${customerCode}))::text AS locked`;
}

export function findEditableDraft(
  tx: Prisma.TransactionClient,
  owner: DraftOwner,
  exceptOrderId?: number,
): Promise<{ id: number } | null> {
  return tx.order.findFirst({
    // A CREDIT_BLOCKED order is also a draft in progress.
    where: {
      ...owner,
      status: { in: ["DRAFT", "CREDIT_BLOCKED"] },
      ...(exceptOrderId === undefined ? {} : { id: { not: exceptOrderId } }),
    },
    orderBy: { id: "asc" },
    select: { id: true },
  });
}

/** Share the same row lock between F05 edits and F07 state transitions. */
export async function lockOrderRow(
  tx: Prisma.TransactionClient,
  orderId: number,
): Promise<boolean> {
  const locked = await tx.$queryRaw<
    { id: number }[]
  >`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
  return locked.length > 0;
}

export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly database: Database) {}

  findCustomer(code: string): Promise<CustomerForOrder | null> {
    return this.database.customer.findUnique({
      where: { code },
      select: customerFields,
    });
  }

  createDraft({
    customerCode,
    userId,
    at,
  }: {
    customerCode: string;
    userId: number;
    at: Date;
  }): Promise<{ orderId: number; created: boolean }> {
    return this.database.$transaction(async (tx) => {
      const owner = { sellerUserId: userId, customerCode };
      await lockDraftOwner(tx, owner);
      const existing = await findEditableDraft(tx, owner);
      if (existing) return { orderId: existing.id, created: false };

      const order = await tx.order.create({
        data: {
          customerCode,
          sellerUserId: userId,
          createdAt: at,
          updatedAt: at,
          history: { create: { from: null, to: "DRAFT", userId, at } },
        },
        select: { id: true },
      });
      return { orderId: order.id, created: true };
    });
  }

  async readOrder(orderId: number): Promise<OrderView | null> {
    const order = await this.database.order.findUnique({
      where: { id: orderId },
      select: {
        ...headerFields,
        source: true,
        erpOrderNumber: true,
        createdAt: true,
        seller: { select: { id: true, name: true } },
        forwardJustification: true,
        refusalReason: true,
        customer: {
          select: {
            ...customerFields,
            legalName: true,
            receivables: unpaidReceivables,
          },
        },
        items: {
          orderBy: { id: "asc" },
          select: {
            ...lineFields,
            subtotalCents: true,
            documentId: true,
            product: { select: { description: true, unit: true } },
          },
        },
      },
    });
    if (!order) return null;

    const {
      customer,
      items,
      source,
      erpOrderNumber,
      createdAt,
      seller,
      forwardJustification,
      refusalReason,
      ...header
    } = order;
    const { receivables, legalName, ...customerFieldsRead } = customer;
    return {
      order: header,
      customer: customerFieldsRead,
      lines: items.map(({ product, ...line }) => ({ ...line, ...product })),
      unpaidReceivables: receivables,
      tracking: {
        customerName: legalName,
        source,
        erpOrderNumber,
        createdAt,
        createdBy: seller,
        forwardJustification,
        refusalReason,
      },
    };
  }

  editOrder<T>(
    orderId: number,
    edit: (snapshot: OrderEditSnapshot) => Promise<T>,
  ): Promise<T | null> {
    return this.database.$transaction(async (tx) => {
      if (!(await lockOrderRow(tx, orderId))) return null;
      return edit(await snapshotOf(tx, orderId));
    });
  }

  draftForDocument<T>(
    input: {
      customerCode: string;
      userId: number;
      documentId: number;
      at: Date;
    },
    edit: (snapshot: OrderEditSnapshot, created: boolean) => Promise<T>,
  ): Promise<T | null> {
    const { customerCode, userId, documentId, at } = input;
    return this.database.$transaction(async (tx) => {
      // A PDF becomes an order once (PM, 2026-12-08): the conditional update
      // locks the document row, so a second confirmation waits and finds it
      // confirmed, even at the same moment.
      const { count } = await tx.document.updateMany({
        where: { id: documentId, orderConfirmedAt: null },
        data: { orderConfirmedAt: at, orderConfirmedByUserId: userId },
      });
      if (count === 0) return null;
      const owner = { sellerUserId: userId, customerCode };
      await lockDraftOwner(tx, owner);
      const existing = await findEditableDraft(tx, owner);
      const orderId =
        existing?.id ??
        (
          await tx.order.create({
            data: {
              customerCode,
              sellerUserId: userId,
              source: "PDF",
              createdAt: at,
              updatedAt: at,
              history: { create: { from: null, to: "DRAFT", userId, at } },
            },
            select: { id: true },
          })
        ).id;
      await tx.document.update({
        where: { id: documentId },
        data: { orderId },
      });
      await lockOrderRow(tx, orderId);
      return edit(await snapshotOf(tx, orderId), existing === null);
    });
  }
}

/** The locked order as F05 edits see it, inside the caller's transaction. */
async function snapshotOf(
  tx: Prisma.TransactionClient,
  orderId: number,
): Promise<OrderEditSnapshot> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      ...headerFields,
      customer: { select: customerFields },
      items: { orderBy: { id: "asc" }, select: lineFields },
    },
  });
  const { customer, items, ...header } = order;

  return {
    order: header,
    customer,
    lines: items,
    findProduct: (code) =>
      tx.product.findUnique({
        where: { code },
        select: {
          code: true,
          description: true,
          unit: true,
          listPriceCents: true,
          active: true,
        },
      }),
    saveLine: async (line, documentId) => {
      const values = { ...line, subtotalCents: subtotalOf(line) };
      await tx.orderItem.upsert({
        where: {
          orderId_productCode: { orderId, productCode: line.productCode },
        },
        create: { orderId, ...values, documentId: documentId ?? null },
        update: values,
      });
    },
    deleteLine: async (productCode) => {
      await tx.orderItem.delete({
        where: { orderId_productCode: { orderId, productCode } },
      });
    },
    finish: async ({ userId, at, reopen }) => {
      const { _sum } = await tx.orderItem.aggregate({
        where: { orderId },
        _sum: { subtotalCents: true },
      });
      const reopening = reopen && header.status === "CREDIT_BLOCKED";
      await tx.order.update({
        where: { id: orderId },
        data: {
          totalCents: _sum.subtotalCents ?? 0,
          draftRevision: { increment: 1 },
          updatedAt: at,
          ...(reopening && { status: "DRAFT" }),
        },
      });
      if (reopening)
        await tx.orderStatusHistory.create({
          data: {
            orderId,
            from: "CREDIT_BLOCKED",
            to: "DRAFT",
            userId,
            at,
          },
        });
    },
    cancel: async ({ userId, at, note }) => {
      await tx.order.update({
        where: { id: orderId },
        data: {
          status: "CANCELLED",
          updatedAt: at,
          history: {
            create: { from: header.status, to: "CANCELLED", userId, at, note },
          },
        },
        select: { id: true },
      });
    },
  };
}
