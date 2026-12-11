import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import {
  submissionProblemSchema,
  submitOrderBodySchema,
  submitOrderParamsSchema,
  submittedOrderSchema,
} from "./order-submission.schemas.js";
import { orderDetailSchema, orderParamsSchema } from "./orders.schemas.js";

// F08 (US-008): forward to finance, the finance queue, approval, and refusal.

const note = (description: string) =>
  z.string().trim().min(1).max(500).openapi({ description });

export const forwardToFinanceBodySchema = z
  .strictObject({
    justification: note(
      "Why the order should be approved above the credit limit; 1 to 500 characters.",
    ),
  })
  .openapi("ForwardToFinanceBody");

export const financeRefusalBodySchema = z
  .strictObject({
    reason: note("Why finance refuses the order; 1 to 500 characters."),
  })
  .openapi("FinanceRefusalBody");

const cents = z.int().nonnegative();

export const financeQueueSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.int().positive(),
        customerCode: z.string(),
        customerName: z.string(),
        sellerName: z.string(),
        totalCents: cents,
        availableLimitCents: z.int().openapi({
          description: "The customer's current available credit (RN-01).",
        }),
        excessCents: cents.openapi({
          description: "How much the total exceeds the available credit.",
        }),
        justification: z.string(),
        forwardedAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("FinanceQueue");

export const financeAlertsSchema = z
  .object({
    items: z.array(
      z.object({
        orderId: z.int().positive(),
        customerName: z.string(),
        sellerName: z.string(),
        totalCents: cents,
        forwardedAt: z.iso.datetime(),
        businessDaysWaiting: z.int().positive(),
      }),
    ),
  })
  .openapi("FinanceAlerts");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: submissionProblemSchema } },
});
const security = [{ bearerAuth: [] }];
const auth = {
  401: problem("Missing, unknown, revoked, or expired session"),
};
const detail = (description: string) => ({
  description,
  content: { "application/json": { schema: orderDetailSchema } },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/alerts/awaiting-finance",
  tags: ["alerts"],
  summary: "List orders awaiting finance for more than one business day",
  security,
  responses: {
    200: {
      description: "Overdue finance decisions across portfolios",
      content: { "application/json": { schema: financeAlertsSchema } },
    },
    ...auth,
    403: problem("Only managers read finance alerts"),
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/forward-to-finance",
  tags: ["orders"],
  summary: "Forward a credit-blocked order to finance with a justification",
  security,
  request: {
    params: orderParamsSchema,
    body: {
      content: { "application/json": { schema: forwardToFinanceBodySchema } },
    },
  },
  responses: {
    200: detail("The order, now AWAITING_FINANCE"),
    400: problem("Invalid order ID, or empty or too long justification"),
    ...auth,
    403: problem("Finance and admins cannot forward orders"),
    404: problem("The order does not exist or belongs to another seller"),
    409: problem("The order is not CREDIT_BLOCKED"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/finance/queue",
  tags: ["finance"],
  summary: "List the orders awaiting finance, oldest forward first",
  security,
  responses: {
    200: {
      description: "Every order awaiting finance",
      content: { "application/json": { schema: financeQueueSchema } },
    },
    ...auth,
    403: problem("Only finance reads the queue"),
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/finance-approval",
  tags: ["orders"],
  summary:
    "Approve an order awaiting finance and send it to the ERP in the same call",
  security,
  request: {
    params: submitOrderParamsSchema,
    body: {
      content: { "application/json": { schema: submitOrderBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Approved and accepted by the ERP",
      content: { "application/json": { schema: submittedOrderSchema } },
    },
    400: problem("Invalid order ID or body"),
    ...auth,
    403: problem("Only finance approves an order"),
    404: problem("The order does not exist"),
    409: problem("Price review required, or the order is not awaiting finance"),
    422: problem(
      "Inactive customer or product, ERP unavailable, or confirmed ERP refusal",
    ),
    502: problem("ERP creation failed or acceptance is uncertain"),
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/finance-refusal",
  tags: ["orders"],
  summary: "Refuse an order awaiting finance with a reason",
  security,
  request: {
    params: orderParamsSchema,
    body: {
      content: { "application/json": { schema: financeRefusalBodySchema } },
    },
  },
  responses: {
    200: detail("The order, now REJECTED"),
    400: problem("Invalid order ID, or empty or too long reason"),
    ...auth,
    403: problem("Only finance refuses an order"),
    404: problem("The order does not exist"),
    409: problem("The order is not awaiting finance"),
  },
});
