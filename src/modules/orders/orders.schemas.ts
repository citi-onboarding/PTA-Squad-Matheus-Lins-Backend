import {
  OrderSource,
  OrderStatus,
} from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { MAX_LINE_QUANTITY } from "./order-draft.rules.js";

const quantity = z.number().int().min(1).max(MAX_LINE_QUANTITY).openapi({
  description: "Whole units, from 1 to 9999.",
});
const cents = z.number().int().openapi({ description: "Integer cents (BRL)." });

export const createOrderBodySchema = z
  .object({ customerCode: z.string().trim().min(1) })
  .openapi("CreateOrderBody");

export const addOrderItemBodySchema = z
  .object({ productCode: z.string().trim().min(1), quantity })
  .openapi("AddOrderItemBody");

export const changeOrderItemBodySchema = z
  .object({ quantity })
  .openapi("ChangeOrderItemBody");

export const orderParamsSchema = z.object({
  id: z.coerce.number().int().positive().openapi({ description: "Order id." }),
});

export const orderItemParamsSchema = orderParamsSchema.extend({
  productCode: z
    .string()
    .trim()
    .min(1)
    .openapi({ description: "Product code." }),
});

const orderItem = z
  .object({
    productCode: z.string(),
    description: z.string(),
    unit: z.string(),
    quantity: z.number().int(),
    unitPriceCents: cents,
    subtotalCents: cents,
    documentId: z.number().int().nullable().openapi({
      description:
        "The triage document that brought the product into the order, or null (F19, US-019).",
    }),
  })
  .openapi("OrderItem");

export const orderDetailSchema = z
  .object({
    id: z.number().int(),
    customerCode: z.string(),
    status: z.enum(OrderStatus),
    items: z.array(orderItem),
    totalCents: cents,
    availableLimitCents: cents,
    excessCents: cents,
    updatedAt: z.iso.datetime().openapi({ description: "Auto-save time." }),
    customerName: z.string(),
    source: z.enum(OrderSource),
    erpOrderNumber: z.number().int().nullable(),
    createdAt: z.iso.datetime(),
    createdBy: z.object({ id: z.number().int(), name: z.string() }),
    forwardJustification: z.string().nullable().openapi({
      description:
        "Why the seller or manager forwarded the credit-blocked order to finance (F08).",
    }),
    refusalReason: z.string().nullable().openapi({
      description: "Why finance refused the order (F08).",
    }),
    canEdit: z.boolean().openapi({
      description:
        "Whether the role, creator, and portfolio let this user edit or submit the order; reading never grants it. Status rules still apply: only DRAFT or CREDIT_BLOCKED orders change.",
    }),
  })
  .openapi("OrderDetail");

const orderProblem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    requestId: z.string(),
  })
  .openapi("OrderProblem");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: orderProblem } },
});
const detail = (description: string) => ({
  description,
  content: { "application/json": { schema: orderDetailSchema } },
});

const security = [{ bearerAuth: [] }];
const common = {
  401: problem("Missing, unknown, revoked, or expired session"),
  403: problem(
    "The role, owner, or portfolio cannot read or act on this order or customer",
  ),
  404: problem("The order, customer, product, or item does not exist"),
};
const editErrors = {
  ...common,
  400: problem("Invalid body or quantity, or a line above 9999 units"),
  409: problem("Only DRAFT or CREDIT_BLOCKED orders can be changed"),
  422: problem(
    "Customer not ACTIVE, product inactive, a 51st item, or an amount above the supported maximum",
  ),
};

openApiRegistry.registerPath({
  method: "post",
  path: "/orders",
  tags: ["orders"],
  summary: "Create a draft, or return the user's open draft for the customer",
  security,
  request: {
    body: {
      content: { "application/json": { schema: createOrderBodySchema } },
    },
  },
  responses: {
    200: detail(
      "The user's open order for this customer, DRAFT or CREDIT_BLOCKED; the first item change returns a CREDIT_BLOCKED order to DRAFT",
    ),
    201: detail("The new draft"),
    400: problem("Invalid body"),
    ...common,
    422: problem("The customer is not ACTIVE"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/orders/{id}",
  tags: ["orders"],
  summary: "Read an order with totals against the available limit",
  security,
  request: { params: orderParamsSchema },
  responses: {
    200: detail("The order"),
    400: problem("Invalid id"),
    ...common,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/items",
  tags: ["orders"],
  summary: "Add an item; a repeated product adds to its line",
  security,
  request: {
    params: orderParamsSchema,
    body: {
      content: { "application/json": { schema: addOrderItemBodySchema } },
    },
  },
  responses: { 200: detail("The updated order"), ...editErrors },
});

openApiRegistry.registerPath({
  method: "patch",
  path: "/orders/{id}/items/{productCode}",
  tags: ["orders"],
  summary: "Set an item's quantity",
  security,
  request: {
    params: orderItemParamsSchema,
    body: {
      content: { "application/json": { schema: changeOrderItemBodySchema } },
    },
  },
  responses: { 200: detail("The updated order"), ...editErrors },
});

openApiRegistry.registerPath({
  method: "delete",
  path: "/orders/{id}/items/{productCode}",
  tags: ["orders"],
  summary: "Remove an item",
  security,
  request: { params: orderItemParamsSchema },
  responses: { 200: detail("The updated order"), ...editErrors },
});

/** Task #38 (F08, RN-12): the optional reason to cancel an order. */
export const cancelOrderBodySchema = z
  .strictObject({
    reason: z.string().trim().max(500).optional().openapi({
      description:
        "Why the order is cancelled; at most 500 characters. Kept as the history note.",
    }),
  })
  .openapi("CancelOrderBody");

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/cancel",
  tags: ["orders"],
  summary: "Cancel a DRAFT or CREDIT_BLOCKED order; CANCELLED is final",
  security,
  request: {
    params: orderParamsSchema,
    body: {
      content: { "application/json": { schema: cancelOrderBodySchema } },
    },
  },
  responses: {
    200: detail("The order, now CANCELLED"),
    ...common,
    400: problem("Invalid order ID, or a reason longer than 500 characters"),
    403: problem(
      "Finance and admins cannot cancel, or the customer left the seller's portfolio",
    ),
    404: problem("The order does not exist or belongs to another seller"),
    409: problem("Only DRAFT or CREDIT_BLOCKED orders can be cancelled"),
  },
});
