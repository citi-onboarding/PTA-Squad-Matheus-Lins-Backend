import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type {
  OrderSource,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import type { TrackedOrderStatus } from "./order-tracking.rules.js";

/**
 * Which orders to list: those `createdBy` created plus, when `portfolio` is a
 * seller code, those of that portfolio's customers; then the optional filters.
 */
export interface OrderListQuery {
  createdBy: number;
  portfolio: string | null;
  q?: string | undefined;
  status?: TrackedOrderStatus | undefined;
  customerCode?: string | undefined;
}

export interface OrderSummary {
  id: number;
  customerCode: string;
  customerName: string;
  createdAt: Date;
  totalCents: number;
  status: OrderStatus;
  erpOrderNumber: number | null;
  source: OrderSource;
  createdBy: { id: number; name: string };
}

export interface OrderHistoryEntry {
  from: OrderStatus | null;
  to: OrderStatus;
  at: Date;
  user: { id: number; name: string } | null;
  note: string | null;
}

/** Who created the order and whose portfolio its customer is in. */
export interface OrderOwnership {
  sellerUserId: number;
  customerSellerCode: string;
}

export interface OrderTrackingRepository {
  /** Newest `createdAt` first, then highest id. */
  listOrders(query: OrderListQuery): Promise<OrderSummary[]>;
  findOwnership(orderId: number): Promise<OrderOwnership | null>;
  /** Oldest first, then lowest id. */
  readHistory(orderId: number): Promise<OrderHistoryEntry[]>;
}

const person = { select: { id: true, name: true } } as const;

/** The visibility scope and filters as one Prisma condition. */
function listWhere({
  createdBy,
  portfolio,
  q,
  status,
  customerCode,
}: OrderListQuery): Prisma.OrderWhereInput {
  return {
    OR: [
      { sellerUserId: createdBy },
      ...(portfolio === null ? [] : [{ customer: { sellerCode: portfolio } }]),
    ],
    ...(status && { status }),
    ...(customerCode !== undefined && { customerCode }),
    ...(q !== undefined && {
      customer: {
        OR: [
          { legalName: { contains: q, mode: "insensitive" } },
          { code: { contains: q, mode: "insensitive" } },
        ],
      },
    }),
  };
}

export class PrismaOrderTrackingRepository implements OrderTrackingRepository {
  constructor(private readonly database: Database) {}

  async listOrders(query: OrderListQuery): Promise<OrderSummary[]> {
    const orders = await this.database.order.findMany({
      where: listWhere(query),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        customerCode: true,
        createdAt: true,
        totalCents: true,
        status: true,
        erpOrderNumber: true,
        source: true,
        customer: { select: { legalName: true } },
        seller: person,
      },
    });
    return orders.map(({ customer, seller, ...order }) => ({
      ...order,
      customerName: customer.legalName,
      createdBy: seller,
    }));
  }

  async findOwnership(orderId: number): Promise<OrderOwnership | null> {
    const order = await this.database.order.findUnique({
      where: { id: orderId },
      select: {
        sellerUserId: true,
        customer: { select: { sellerCode: true } },
      },
    });
    return order
      ? {
          sellerUserId: order.sellerUserId,
          customerSellerCode: order.customer.sellerCode,
        }
      : null;
  }

  readHistory(orderId: number): Promise<OrderHistoryEntry[]> {
    return this.database.orderStatusHistory.findMany({
      where: { orderId },
      orderBy: [{ at: "asc" }, { id: "asc" }],
      select: { from: true, to: true, at: true, note: true, user: person },
    });
  }
}
