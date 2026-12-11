import { calculateCustomerCredit } from "../../shared/customer-credit.js";
import { canAccessCustomer } from "../../shared/customer-portfolio.js";
import type {
  OrderSource,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import {
  canActOnOrder,
  canCreateOrders,
  canEditOrder,
  canReadOrder,
} from "./order-access.js";
import type { OrderPrincipal } from "./order-access.js";
import { planAdd, planChange, planRemove } from "./order-draft.rules.js";
import type { LinePlan } from "./order-draft.rules.js";
import type {
  OrderEditSnapshot,
  OrderRepository,
  OrderView,
  ProductForOrder,
} from "./orders.repository.js";

export type OrderErrorCode =
  | "INVALID_QUANTITY"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "NOT_EDITABLE"
  | "UNPROCESSABLE";

/** A rule the request broke; the routes map `code` to the HTTP status. */
export class OrderRuleError extends Error {
  constructor(
    readonly code: OrderErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = "OrderRuleError";
  }
}

export interface OrderItemDetail {
  productCode: string;
  description: string;
  unit: string;
  quantity: number;
  unitPriceCents: number;
  subtotalCents: number;
  /** The triage document that brought the product, or null (F19 #18). */
  documentId: number | null;
}

export interface OrderDetail {
  id: number;
  customerCode: string;
  status: OrderStatus;
  items: OrderItemDetail[];
  totalCents: number;
  availableLimitCents: number;
  excessCents: number;
  updatedAt: Date;
  customerName: string;
  source: OrderSource;
  erpOrderNumber: number | null;
  createdAt: Date;
  createdBy: { id: number; name: string };
  /** Whether the role, creator, and portfolio allow editing (F09); status apart. */
  canEdit: boolean;
}

const EDITABLE: readonly OrderStatus[] = ["DRAFT", "CREDIT_BLOCKED"];

const forbidden = () =>
  new OrderRuleError("FORBIDDEN", "Order access is denied.");
const notFound = (what: string) =>
  new OrderRuleError("NOT_FOUND", `The ${what} was not found.`);
const customerNotActive = () =>
  new OrderRuleError("UNPROCESSABLE", "The customer is not active.");

/** Turns a rejected line plan into the error the request gets. */
function lineOf(plan: LinePlan) {
  if (plan.kind === "ok") return plan.line;
  if (plan.kind === "too-many-items")
    throw new OrderRuleError(
      "UNPROCESSABLE",
      "O pedido pode ter no máximo 50 itens.",
    );
  if (plan.kind === "amount-out-of-range")
    throw new OrderRuleError(
      "UNPROCESSABLE",
      "The order amount exceeds the supported maximum.",
    );
  if (plan.kind === "quantity-out-of-range")
    throw new OrderRuleError(
      "INVALID_QUANTITY",
      "A line holds from 1 to 9999 units.",
    );
  throw notFound("order item");
}

async function activeProduct(
  snapshot: OrderEditSnapshot,
  code: string,
): Promise<ProductForOrder> {
  const product = await snapshot.findProduct(code);
  if (!product) throw notFound("product");
  if (!product.active)
    throw new OrderRuleError("UNPROCESSABLE", "The product is not active.");
  return product;
}

/**
 * Plans the line with the product's current list price (RN-05, RN-04) and
 * saves it; a rejected plan throws the matching rule error.
 */
async function saveAtListPrice(
  snapshot: OrderEditSnapshot,
  item: { productCode: string; quantity: number },
  plan: typeof planAdd,
): Promise<void> {
  const product = await activeProduct(snapshot, item.productCode);
  await snapshot.saveLine(
    lineOf(
      plan(
        snapshot.lines,
        item.productCode,
        item.quantity,
        product.listPriceCents,
      ),
    ),
  );
}

/**
 * Order drafts (F05, US-005): creation and item changes with list prices,
 * totals against the available limit, and role and portfolio access (RN-08).
 */
export class OrderDraftService {
  constructor(private readonly repository: OrderRepository) {}

  async createDraft(
    principal: OrderPrincipal,
    customerCode: string,
    now: Date,
  ): Promise<{ created: boolean; order: OrderDetail }> {
    if (!canCreateOrders(principal.role)) throw forbidden();
    const customer = await this.repository.findCustomer(customerCode);
    if (!customer) throw notFound("customer");
    if (!canAccessCustomer(principal, customer.sellerCode)) throw forbidden();
    if (customer.status !== "ACTIVE") throw customerNotActive();

    const { orderId, created } = await this.repository.createDraft({
      customerCode,
      userId: principal.id,
      at: now,
    });
    return { created, order: await this.detail(principal, orderId, now) };
  }

  /**
   * Creates or completes the user's draft for the customer from a confirmed
   * document proposal (F19 #18), in one transaction with the F05 rules: list
   * prices, one line per product summing quantities, at most 50 items.
   */
  async draftFromDocument(
    principal: OrderPrincipal,
    input: {
      customerCode: string;
      documentId: number;
      items: readonly { productCode: string; quantity: number }[];
    },
    now: Date,
  ): Promise<{ completedExisting: boolean; order: OrderDetail }> {
    if (!canCreateOrders(principal.role)) throw forbidden();
    const customer = await this.repository.findCustomer(input.customerCode);
    if (!customer) throw notFound("customer");
    if (!canAccessCustomer(principal, customer.sellerCode)) throw forbidden();
    if (customer.status !== "ACTIVE") throw customerNotActive();

    const drafted = await this.repository.draftForDocument(
      {
        customerCode: input.customerCode,
        userId: principal.id,
        documentId: input.documentId,
        at: now,
      },
      async (snapshot, created) => {
        const lines = [...snapshot.lines];
        for (const item of input.items) {
          const product = await activeProduct(snapshot, item.productCode);
          const line = lineOf(
            planAdd(
              lines,
              item.productCode,
              item.quantity,
              product.listPriceCents,
            ),
          );
          await snapshot.saveLine(line, input.documentId);
          const index = lines.findIndex(
            (current) => current.productCode === line.productCode,
          );
          if (index === -1) lines.push(line);
          else lines[index] = line;
        }
        await snapshot.finish({ userId: principal.id, at: now, reopen: true });
        return { orderId: snapshot.order.id, created };
      },
    );
    // A PDF becomes an order once, even after its draft is gone (PM, 2026-12-08).
    if (drafted === null)
      throw new OrderRuleError(
        "NOT_EDITABLE",
        "The document was already confirmed.",
      );
    return {
      completedExisting: !drafted.created,
      order: await this.detail(principal, drafted.orderId, now),
    };
  }

  async getOrder(
    principal: OrderPrincipal,
    orderId: number,
    now: Date,
  ): Promise<OrderDetail> {
    const view = await this.repository.readOrder(orderId);
    if (!view) throw notFound("order");
    if (!canReadOrder(principal, view.order, view.customer.sellerCode))
      throw forbidden();
    return toDetail(view, now, principal);
  }

  addItem(
    principal: OrderPrincipal,
    orderId: number,
    item: { productCode: string; quantity: number },
    now: Date,
  ): Promise<OrderDetail> {
    return this.editItems(principal, orderId, now, (snapshot) =>
      saveAtListPrice(snapshot, item, planAdd),
    );
  }

  changeItem(
    principal: OrderPrincipal,
    orderId: number,
    item: { productCode: string; quantity: number },
    now: Date,
  ): Promise<OrderDetail> {
    return this.editItems(principal, orderId, now, async (snapshot) => {
      // A product not in the order is 404 before its price is looked up.
      if (!snapshot.lines.some((line) => line.productCode === item.productCode))
        throw notFound("order item");
      await saveAtListPrice(snapshot, item, planChange);
    });
  }

  removeItem(
    principal: OrderPrincipal,
    orderId: number,
    productCode: string,
    now: Date,
  ): Promise<OrderDetail> {
    return this.editItems(principal, orderId, now, async (snapshot) => {
      if (planRemove(snapshot.lines, productCode).kind !== "ok")
        throw notFound("order item");
      await snapshot.deleteLine(productCode);
    });
  }

  /**
   * Task #38 (F08, RN-12): the order's seller or the manager cancels a DRAFT or
   * CREDIT_BLOCKED order under the same access rules as item changes; another
   * seller's order reads as missing. CANCELLED is final.
   */
  async cancel(
    principal: OrderPrincipal,
    orderId: number,
    reason: string | null,
    now: Date,
  ): Promise<OrderDetail> {
    const cancelled = await this.repository.editOrder(
      orderId,
      async (snapshot) => {
        if (
          principal.role === "SELLER" &&
          snapshot.order.sellerUserId !== principal.id
        )
          throw notFound("order");
        if (!canEditOrder(principal, snapshot.order)) throw forbidden();
        if (!canAccessCustomer(principal, snapshot.customer.sellerCode))
          throw forbidden();
        if (!EDITABLE.includes(snapshot.order.status))
          throw new OrderRuleError(
            "NOT_EDITABLE",
            "Only DRAFT or CREDIT_BLOCKED orders can be cancelled.",
          );
        await snapshot.cancel({ userId: principal.id, at: now, note: reason });
        return true;
      },
    );
    if (cancelled === null) throw notFound("order");
    return this.detail(principal, orderId, now);
  }

  /**
   * Runs one item change on the locked order: access, editable status (DRAFT
   * or CREDIT_BLOCKED), active customer, then the change; a CREDIT_BLOCKED
   * order returns to DRAFT (RN-12).
   */
  private async editItems(
    principal: OrderPrincipal,
    orderId: number,
    now: Date,
    change: (snapshot: OrderEditSnapshot) => Promise<void>,
  ): Promise<OrderDetail> {
    const edited = await this.repository.editOrder(
      orderId,
      async (snapshot) => {
        if (!canEditOrder(principal, snapshot.order)) throw forbidden();
        // A seller keeps reading a draft whose customer left their portfolio,
        // but can no longer change it (RN-08).
        if (!canAccessCustomer(principal, snapshot.customer.sellerCode))
          throw forbidden();
        if (!EDITABLE.includes(snapshot.order.status))
          throw new OrderRuleError(
            "NOT_EDITABLE",
            "Only DRAFT or CREDIT_BLOCKED orders can be changed.",
          );
        if (snapshot.customer.status !== "ACTIVE") throw customerNotActive();
        await change(snapshot);
        await snapshot.finish({ userId: principal.id, at: now, reopen: true });
        return true;
      },
    );
    if (edited === null) throw notFound("order");
    return this.detail(principal, orderId, now);
  }

  private async detail(
    principal: OrderPrincipal,
    orderId: number,
    now: Date,
  ): Promise<OrderDetail> {
    const view = await this.repository.readOrder(orderId);
    if (!view) throw notFound("order");
    return toDetail(view, now, principal);
  }
}

/**
 * Total against the available limit (RN-01), excess never negative, and the
 * creator, source, and editing permission of this user (F09).
 */
function toDetail(
  view: OrderView,
  now: Date,
  principal: OrderPrincipal,
): OrderDetail {
  const { availableLimitCents } = calculateCustomerCredit(
    view.customer.creditLimitCents,
    view.unpaidReceivables,
    now,
  );
  const { id, customerCode, status, totalCents, updatedAt } = view.order;
  return {
    id,
    customerCode,
    status,
    items: view.lines.map((line) => ({ ...line })),
    totalCents,
    availableLimitCents,
    excessCents: Math.max(0, totalCents - availableLimitCents),
    updatedAt,
    ...view.tracking,
    canEdit: canActOnOrder(principal, view.order, view.customer.sellerCode),
  };
}
