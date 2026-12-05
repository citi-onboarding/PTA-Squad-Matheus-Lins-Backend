import {
  ChurnBand,
  CustomerStatus,
} from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";

export const customerSearchQuerySchema = z.object({
  q: z.string().trim().min(1).optional().openapi({
    description:
      "Part of the legal name or code, ignoring case and accents, or part of the CNPJ with optional punctuation. Omit to list the authorized portfolio.",
  }),
});

export const customerCodeParamsSchema = z.object({
  code: z.string().regex(/\S/).openapi({
    description: "Exact ERP customer code.",
  }),
});

const cents = z.number().int().openapi({ description: "Integer cents (BRL)." });

const lastUpdatedAt = z.iso.datetime().openapi({
  description:
    "When the customer and its receivables were last confirmed with the ERP: the later of the customer's last refresh and the earlier of the last clean customer and receivable syncs (successful, no rejected record). A sync that writes only the customer does not advance it; before any confirmation it is when the customer was last stored (F03, US-003).",
});

const customerItem = z
  .object({
    code: z.string(),
    legalName: z.string(),
    cnpj: z.string(),
    city: z.string(),
    state: z.string(),
    sellerCode: z.string(),
    status: z.enum(CustomerStatus),
    availableLimitCents: cents,
  })
  .openapi("CustomerSearchItem");

export const customerSearchResultSchema = z
  .object({ items: z.array(customerItem) })
  .openapi("CustomerSearchResult");

const overdueReceivable = z
  .object({
    number: z.number().int(),
    installment: z.string(),
    amountCents: cents,
    dueAt: z.iso.datetime(),
    daysOverdue: z.number().int().nonnegative().openapi({
      description: "Elapsed civil days in America/Recife, floored at zero.",
    }),
  })
  .openapi("CustomerOverdueReceivable");

export const customerDetailSchema = customerItem
  .extend({
    segment: z.string(),
    registeredAt: z.iso.datetime(),
    creditLimitCents: cents,
    openAmountCents: cents,
    overdueAmountCents: cents,
    overdueReceivables: z.array(overdueReceivable),
    lastUpdatedAt,
    churnRisk: z
      .object({
        band: z.enum(ChurnBand),
        mainReason: z.string(),
        calculatedAt: z.iso.datetime(),
      })
      .nullable()
      .openapi("CustomerChurnRisk", {
        description:
          "Latest churn-model result of the customer, or null when none exists (US-004).",
      }),
  })
  .openapi("CustomerDetail");

const customerProblem = z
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
  .openapi("CustomerProblem");

export const customerRefreshUnavailable = customerProblem
  .extend({ lastUpdatedAt })
  .openapi("CustomerRefreshUnavailable");

function problem(description: string) {
  return {
    description,
    content: { "application/problem+json": { schema: customerProblem } },
  };
}

const security = [{ bearerAuth: [] }];
const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("The session cannot access the requested portfolio"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "get",
  path: "/customers",
  tags: ["customers"],
  summary: "Search customers and their available credit",
  security,
  request: { query: customerSearchQuerySchema },
  responses: {
    200: {
      description: "Matching customers within the authorized portfolio",
      content: { "application/json": { schema: customerSearchResultSchema } },
    },
    400: problem("The search term is blank or supplied more than once"),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/customers/{code}",
  tags: ["customers"],
  summary: "Consult a customer and their credit breakdown",
  security,
  request: { params: customerCodeParamsSchema },
  responses: {
    200: {
      description: "Customer details and overdue receivables",
      content: { "application/json": { schema: customerDetailSchema } },
    },
    400: problem("The customer code is blank"),
    404: problem("The customer code does not exist"),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/customers/{code}/refresh",
  tags: ["customers"],
  summary: "Refresh a customer and its receivables from the ERP",
  description:
    "Re-reads the customer record and receivables from the ERP, stores them, and returns the recalculated detail (F03, US-003, RN-01, RN-15). Not stored codes and other portfolios are answered without calling the ERP.",
  security,
  request: { params: customerCodeParamsSchema },
  responses: {
    200: {
      description: "The refreshed customer detail",
      content: { "application/json": { schema: customerDetailSchema } },
    },
    400: problem("The customer code is blank"),
    404: problem("The customer is not stored or the ERP does not have it"),
    503: {
      description:
        "The ERP did not answer, returned untrusted data, or reached its usage limit; the stored data is unchanged",
      content: {
        "application/problem+json": { schema: customerRefreshUnavailable },
      },
    },
    ...errors,
  },
});
