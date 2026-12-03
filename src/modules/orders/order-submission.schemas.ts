import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { MAX_AMOUNT_CENTS } from "./order-draft.rules.js";
import { orderParamsSchema } from "./orders.schemas.js";

export const submitOrderParamsSchema = orderParamsSchema.extend({
  id: orderParamsSchema.shape.id.max(MAX_AMOUNT_CENTS),
});

export const submitOrderBodySchema = z
  .strictObject({
    confirmPrices: z.boolean().default(false),
    priceReviewId: z.uuid().optional().openapi({
      description: "Identifies the exact price review being confirmed.",
    }),
  })
  .openapi("SubmitOrderBody");

export const priceChangeSchema = z.object({
  productCode: z.string(),
  oldUnitPriceCents: z.int().nonnegative(),
  newUnitPriceCents: z.int().nonnegative(),
});

export const priceReviewSchema = z.object({
  id: z.uuid(),
  revision: z.int().nonnegative(),
  userId: z.int().positive(),
  requiresId: z.boolean(),
  changes: z.array(priceChangeSchema).min(1),
});

export const submittedOrderSchema = z
  .object({
    id: z.int().positive(),
    status: z.literal("SENT_TO_ERP"),
    erpOrderNumber: z.int().positive(),
  })
  .openapi("SubmittedOrder");

export const submissionProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.int(),
    detail: z.string(),
    instance: z.string(),
    requestId: z.string(),
    code: z.string().optional(),
    totalCents: z.int().nonnegative().optional(),
    changes: z.array(priceChangeSchema).optional(),
    priceReviewId: z.uuid().optional(),
    availableLimitCents: z.int().nullable().optional(),
    reason: z
      .enum(["ERP_UNAVAILABLE", "CUSTOMER_NOT_ACTIVE", "CREDIT_LIMIT_EXCEEDED"])
      .optional(),
    excessCents: z.int().nonnegative().nullable().optional(),
  })
  .openapi("OrderSubmissionProblem");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: submissionProblemSchema } },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/orders/{id}/submit",
  tags: ["orders"],
  summary: "Submit a sales order or recover a previous ERP submission",
  security: [{ bearerAuth: [] }],
  request: {
    params: submitOrderParamsSchema,
    body: {
      content: { "application/json": { schema: submitOrderBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        "ERP acceptance for this order, including an already sent order",
      content: { "application/json": { schema: submittedOrderSchema } },
    },
    400: problem("Invalid order ID or submission body"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(
      "The role, ownership, or portfolio does not permit submission",
    ),
    404: problem("The order does not exist"),
    409: problem(
      "Price review required, order is not submittable, or replay requires reconciliation",
    ),
    422: problem(
      "Credit or customer block, invalid draft items, or confirmed ERP refusal",
    ),
    502: problem("ERP creation failed or acceptance is uncertain"),
    503: problem("Current ERP products or credit could not be verified"),
  },
});

export type SubmitOrderBody = z.infer<typeof submitOrderBodySchema>;
export type SubmittedOrder = z.infer<typeof submittedOrderSchema>;
export type PriceReview = z.infer<typeof priceReviewSchema>;
