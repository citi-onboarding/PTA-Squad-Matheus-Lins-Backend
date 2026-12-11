import {
  OrderSource,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { TRACKED_ORDER_STATUSES } from "./order-tracking.rules.js";
import { orderParamsSchema } from "./orders.schemas.js";

const cents = z.number().int().openapi({ description: "Integer cents (BRL)." });

export const orderPersonSchema = z
  .object({ id: z.number().int(), name: z.string() })
  .openapi("OrderPerson");

export const orderListQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional().openapi({
    description:
      "Part of the customer's legal name or code, case-insensitive; 1 to 100 characters after trimming.",
  }),
  status: z.enum(TRACKED_ORDER_STATUSES).optional().openapi({
    description: "One of the order statuses the portal shows.",
  }),
  customerCode: z.string().trim().min(1).optional().openapi({
    description: "Exact customer code.",
  }),
  sellerUserId: z.coerce.number().int().positive().optional().openapi({
    description:
      "Who created the order (task #36); applies to the manager and finance, ignored for a seller.",
  }),
});

const orderSummary = z
  .object({
    id: z.number().int(),
    customerCode: z.string(),
    customerName: z.string(),
    createdAt: z.iso.datetime(),
    totalCents: cents,
    status: z.enum(OrderStatus),
    erpOrderNumber: z.number().int().nullable(),
    source: z.enum(OrderSource),
    createdBy: orderPersonSchema,
  })
  .openapi("OrderSummary");

export const orderListSchema = z
  .object({ items: z.array(orderSummary) })
  .openapi("OrderList");

/** The users who created orders, for the seller filter (task #36). */
export const orderSellersSchema = z
  .object({ items: z.array(orderPersonSchema) })
  .openapi("OrderSellers");

const historyEntry = z
  .object({
    from: z.enum(OrderStatus).nullable(),
    to: z.enum(OrderStatus),
    at: z.iso.datetime(),
    user: orderPersonSchema.nullable(),
    note: z.string().nullable(),
  })
  .openapi("OrderHistoryEntry");

export const orderHistorySchema = z
  .object({ items: z.array(historyEntry) })
  .openapi("OrderHistory");

const trackingProblem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    requestId: z.string(),
  })
  .openapi("OrderTrackingProblem");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: trackingProblem } },
});

const security = [{ bearerAuth: [] }];

openApiRegistry.registerPath({
  method: "get",
  path: "/orders",
  tags: ["orders"],
  summary:
    "List the user's visible orders, newest first: a seller's own and portfolio orders; every order for the manager and finance",
  security,
  request: { query: orderListQuerySchema },
  responses: {
    200: {
      description: "The orders, possibly none",
      content: { "application/json": { schema: orderListSchema } },
    },
    400: problem(
      "Invalid status or sellerUserId, or q empty or longer than 100 characters",
    ),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem("Administrators cannot list orders"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/orders/sellers",
  tags: ["orders"],
  summary: "List the users who created orders, by name, for the seller filter",
  security,
  responses: {
    200: {
      description: "The users who created at least one order",
      content: { "application/json": { schema: orderSellersSchema } },
    },
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem("Only the manager and finance read the sellers list"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/orders/{id}/history",
  tags: ["orders"],
  summary: "Read an order's status changes, oldest first",
  security,
  request: { params: orderParamsSchema },
  responses: {
    200: {
      description: "Every status change with from, to, time, user, and note",
      content: { "application/json": { schema: orderHistorySchema } },
    },
    400: problem("Invalid id"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(
      "A seller who did not create the order and whose portfolio does not hold its customer, or an administrator",
    ),
    404: problem("The order does not exist"),
  },
});
