import type { CreditReceivable } from "../../shared/customer-credit.js";
import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type { OrderStatus } from "../../shared/database/generated/enums.js";
import { subtotalOf, totalOf } from "./order-draft.rules.js";
import type { DraftLine } from "./order-draft.rules.js";
import {
  findEditableDraft,
  lineFields,
  lockDraftOwner,
  lockOrderRow,
  unpaidReceivables,
} from "./orders.repository.js";
import type { DraftOwner } from "./orders.repository.js";

const fields = {
  id: true,
  customerCode: true,
  sellerUserId: true,
  status: true,
  totalCents: true,
  draftRevision: true,
  priceReview: true,
  submissionKey: true,
  submissionPayload: true,
  submissionStartedAt: true,
  submissionRefused: true,
  financeDecisionAt: true,
  erpOrderNumber: true,
  customer: { select: { sellerCode: true, status: true } },
  items: { orderBy: { id: "asc" }, select: lineFields },
} as const satisfies Prisma.OrderSelect;

type SubmissionOrder = Prisma.OrderGetPayload<{ select: typeof fields }>;

export interface SubmissionSnapshot {
  order: Omit<SubmissionOrder, "customer" | "items">;
  customer: SubmissionOrder["customer"];
  lines: DraftLine[];
}

interface SaveReview {
  review: Prisma.InputJsonObject;
  at: Date;
  lines?: readonly DraftLine[];
}

interface Transition {
  status: OrderStatus;
  userId: number;
  at: Date;
  note?: string;
  submissionKey?: string | null;
  submissionPayload?: string | null;
  submissionStartedAt?: Date | null;
  submissionRefused?: boolean;
  erpOrderNumber?: number | null;
  /** F08: who approved the order and when. */
  financeDecisionByUserId?: number;
  financeDecisionAt?: Date;
  lines?: readonly DraftLine[];
}

export interface LockedSubmission extends SubmissionSnapshot {
  readCredit(): Promise<{
    creditLimitCents: number;
    unpaidReceivables: CreditReceivable[];
  }>;
  saveReview(input: SaveReview): Promise<void>;
  transition(input: Transition): Promise<void>;
  /** Only with the advisory lock for this order's seller and customer. */
  hasOtherEditableDraft(): Promise<boolean>;
}

export interface OrderSubmissionRepository {
  read(orderId: number): Promise<SubmissionSnapshot | null>;
  /** The callback is inside a short database transaction. */
  withLocked<T>(
    orderId: number,
    run: (submission: LockedSubmission) => Promise<T>,
    draftOwner?: DraftOwner,
  ): Promise<T | null>;
}

function snapshot({ customer, items, ...order }: SubmissionOrder) {
  return { customer, order, lines: items };
}

function priceUpdates(
  orderId: number,
  lines: readonly DraftLine[] | undefined,
) {
  if (!lines) return {};
  return {
    totalCents: totalOf(lines),
    items: {
      update: lines.map((line) => ({
        where: {
          orderId_productCode: { orderId, productCode: line.productCode },
        },
        data: {
          unitPriceCents: line.unitPriceCents,
          subtotalCents: subtotalOf(line),
        },
      })),
    },
  };
}

export class PrismaOrderSubmissionRepository implements OrderSubmissionRepository {
  constructor(private readonly database: Database) {}

  async read(orderId: number): Promise<SubmissionSnapshot | null> {
    const order = await this.database.order.findUnique({
      where: { id: orderId },
      select: fields,
    });
    return order && snapshot(order);
  }

  withLocked<T>(
    orderId: number,
    run: (submission: LockedSubmission) => Promise<T>,
    draftOwner?: DraftOwner,
  ): Promise<T | null> {
    return this.database.$transaction(async (tx) => {
      if (draftOwner) await lockDraftOwner(tx, draftOwner);
      if (!(await lockOrderRow(tx, orderId))) return null;

      // The customer refresh updates this row before writing its receivables.
      await tx.$queryRaw`SELECT "code" FROM "Customer" WHERE "code" = (SELECT "customerCode" FROM "Order" WHERE id = ${orderId}) FOR SHARE`;

      const current = snapshot(
        await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: fields,
        }),
      );
      const where = { id: orderId };
      // Several transitions may run in one transaction (F08 approval): each
      // history row starts from the status the previous one wrote.
      let status = current.order.status;

      return run({
        ...current,
        readCredit: async () => {
          const { creditLimitCents, receivables } =
            await tx.customer.findUniqueOrThrow({
              where: { code: current.order.customerCode },
              select: {
                creditLimitCents: true,
                receivables: unpaidReceivables,
              },
            });
          return { creditLimitCents, unpaidReceivables: receivables };
        },
        saveReview: async ({ review, at, lines }) => {
          await tx.order.update({
            where,
            data: {
              priceReview: review,
              updatedAt: at,
              ...priceUpdates(orderId, lines),
              ...(lines && { draftRevision: { increment: 1 } }),
            },
            select: { id: true },
          });
        },
        transition: async ({
          status: to,
          userId,
          at,
          note,
          lines,
          ...changes
        }) => {
          const from = status;
          status = to;
          await tx.order.update({
            where,
            data: {
              ...changes,
              ...priceUpdates(orderId, lines),
              status: to,
              // Starting a send consumes the confirmed price review.
              ...(to === "SUBMITTING" && {
                draftRevision: { increment: 1 },
                priceReview: Prisma.DbNull,
              }),
              updatedAt: at,
              history: {
                create: {
                  from,
                  to,
                  userId,
                  at,
                  ...(note && { note }),
                },
              },
            },
            select: { id: true },
          });
        },
        hasOtherEditableDraft: async () => {
          if (
            draftOwner?.sellerUserId !== current.order.sellerUserId ||
            draftOwner.customerCode !== current.order.customerCode
          ) {
            throw new Error(
              "The editable draft lookup requires the owner lock.",
            );
          }
          return (await findEditableDraft(tx, draftOwner, orderId)) !== null;
        },
      });
    });
  }
}
