import type { Database } from "../../shared/database/create-database.js";
import type { OrderStatus } from "../../shared/database/generated/enums.js";

export interface OrderForCreditCheck {
  id: number;
  customerCode: string;
  status: OrderStatus;
  totalCents: number;
}

export interface OrderCreditRepository {
  findOrder(orderId: number): Promise<OrderForCreditCheck | null>;
  /**
   * Moves a DRAFT order to CREDIT_BLOCKED and records the change with the user
   * and time (RN-12). Does nothing when the order is no longer DRAFT.
   */
  markCreditBlocked(orderId: number, userId: number, at: Date): Promise<void>;
}

export class PrismaOrderCreditRepository implements OrderCreditRepository {
  constructor(private readonly database: Database) {}

  findOrder(orderId: number): Promise<OrderForCreditCheck | null> {
    return this.database.order.findUnique({
      where: { id: orderId },
      select: { id: true, customerCode: true, status: true, totalCents: true },
    });
  }

  async markCreditBlocked(
    orderId: number,
    userId: number,
    at: Date,
  ): Promise<void> {
    await this.database.$transaction(async (tx) => {
      // The status filter lets only one of two concurrent checks of the same
      // draft record the block.
      const { count } = await tx.order.updateMany({
        where: { id: orderId, status: "DRAFT" },
        data: { status: "CREDIT_BLOCKED" },
      });
      if (count === 0) return;
      await tx.orderStatusHistory.create({
        data: { orderId, from: "DRAFT", to: "CREDIT_BLOCKED", userId, at },
      });
    });
  }
}
