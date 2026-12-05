import { ChurnBand } from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";

/** Longest contact note the API accepts (meeting 2026-12-02, F27). */
export const CONTACT_NOTE_MAX_LENGTH = 500;

const filterText = (description: string) =>
  z.string().trim().min(1).optional().openapi({ description });

export const churnRiskListQuerySchema = z.object({
  band: z.enum(ChurnBand).optional().openapi({
    description:
      "One band of the latest result. Omit to list HIGH and MEDIUM customers.",
  }),
  sellerCode: filterText("Exact seller code of the customer, trimmed."),
  segment: filterText("Exact segment of the customer, trimmed."),
});

export const churnRiskCustomerParamsSchema = z.object({
  customerCode: z.string().regex(/\S/).openapi({
    description: "Exact ERP customer code.",
  }),
});

export const churnContactBodySchema = z.object({
  note: z
    .string()
    .trim()
    .max(CONTACT_NOTE_MAX_LENGTH)
    .nullish()
    .transform((note) => (note?.length ? note : null))
    .openapi({
      description: `Optional note, trimmed, up to ${String(CONTACT_NOTE_MAX_LENGTH)} characters; blank is stored as null.`,
    }),
});

const person = z
  .object({ id: z.number().int(), name: z.string() })
  .openapi("ChurnContactUser");

const lastContact = z
  .object({
    contactedAt: z.iso.datetime(),
    user: person,
    note: z.string().nullable(),
  })
  .openapi("ChurnLastContact");

const churnRiskItem = z
  .object({
    customerCode: z.string(),
    customerName: z.string(),
    segment: z.string(),
    seller: z.object({
      code: z.string(),
      name: z.string().nullable().openapi({
        description: "Name of the seller user with this code, or null.",
      }),
    }),
    band: z.enum(ChurnBand),
    probability: z.number().min(0).max(1),
    mainReason: z.string(),
    calculatedAt: z.iso.datetime(),
    lastPurchaseAt: z.iso.datetime().nullable().openapi({
      description: "Latest receivable issue date, or null.",
    }),
    revenueLast12MonthsCents: z.number().int().openapi({
      description:
        "Integer cents (BRL) of the receivables issued in the 12 months before the request.",
    }),
    lastContact: lastContact.nullable().openapi({
      description:
        "Most recent contact the user may see: a seller sees only their own.",
    }),
  })
  .openapi("ChurnRiskItem");

export const churnRiskListSchema = z
  .object({ items: z.array(churnRiskItem) })
  .openapi("ChurnRiskList");

export const churnContactSchema = z
  .object({
    id: z.number().int(),
    customerCode: z.string(),
    contactedAt: z.iso.datetime(),
    note: z.string().nullable(),
    user: person,
  })
  .openapi("ChurnContact");

const churnProblem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    requestId: z.string(),
    errors: z
      .array(z.object({ path: z.string(), message: z.string() }))
      .optional(),
  })
  .openapi("ChurnProblem");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: churnProblem } },
});

const security = [{ bearerAuth: [] }];
const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("Administrator, or seller without a seller code"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "get",
  path: "/churn-risks",
  tags: ["churn-risks"],
  summary:
    "List the customers at risk the user may see: latest result per active customer, highest probability first",
  security,
  request: { query: churnRiskListQuerySchema },
  responses: {
    200: {
      description: "The customers at risk, possibly none",
      content: { "application/json": { schema: churnRiskListSchema } },
    },
    400: problem("An invalid band, or a blank seller code or segment"),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/churn-risks/{customerCode}/contacts",
  tags: ["churn-risks"],
  summary: "Record a contact with a customer, at the server time",
  security,
  request: {
    params: churnRiskCustomerParamsSchema,
    body: {
      content: { "application/json": { schema: churnContactBodySchema } },
    },
  },
  responses: {
    201: {
      description: "The recorded contact",
      content: { "application/json": { schema: churnContactSchema } },
    },
    400: problem("The note is not text or has more than 500 characters"),
    404: problem("Unknown customer, or outside the seller's portfolio"),
    ...errors,
  },
});
