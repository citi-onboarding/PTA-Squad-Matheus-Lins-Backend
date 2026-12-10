import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { CONTRACT_STATUSES, isCalendarDate } from "./contract-notice.js";

export const INT_MAX = 2_147_483_647;

export const calendarDate = z
  .string()
  .refine(isCalendarDate, "Use an existing date as YYYY-MM-DD.")
  .openapi({ format: "date", example: "2027-03-31" });

const status = z.enum(CONTRACT_STATUSES).openapi({
  description:
    "ON_TIME: more than 30 days to the notice deadline. NOTICE_DUE: 0 to 30 days. NOTICE_OVERDUE: the deadline passed and the term has not ended. EXPIRED: the end date passed. Today is the America/Recife calendar date.",
});

const paymentTermDays = z
  .array(z.number().int().min(1).max(365))
  .min(1)
  .max(12)
  .refine(
    (terms) =>
      terms.every(
        (term, index) => index === 0 || term > (terms[index - 1] ?? 0),
      ),
    "Payment terms must be distinct and ascending.",
  )
  .openapi({
    description: "Days after the invoice for each installment, ascending.",
    example: [30, 60, 90],
  });

export const createContractBodySchema = z
  .object({
    number: z.string().trim().min(1).max(50),
    customerCode: z.string().trim().min(1).max(20),
    startDate: calendarDate,
    endDate: calendarDate,
    noticeDays: z.number().int().min(0).max(3650),
    autoRenewal: z.boolean(),
    paymentTermDays,
    minimumMonthlyVolumeCents: z
      .number()
      .int()
      .min(0)
      .max(INT_MAX)
      .openapi({ description: "Integer cents (BRL)." }),
    hasAmendment: z.boolean(),
    documentId: z
      .number()
      .int()
      .min(1)
      .max(INT_MAX)
      .nullable()
      .optional()
      .transform((value) => value ?? null)
      .openapi({
        description: "The triage document the contract came from, if any.",
      }),
  })
  .refine(({ startDate, endDate }) => endDate >= startDate, {
    message: "The end date must not be before the start date.",
    path: ["endDate"],
  })
  .openapi("CreateContractBody");

export const contractListQuerySchema = z.object({
  status: status.optional(),
  customerCode: z.string().trim().min(1).optional().openapi({
    description: "Exact ERP customer code.",
  }),
});

export const contractIdParamsSchema = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/, "Use a positive integer.")
    .transform(Number)
    .pipe(z.number().max(INT_MAX))
    .openapi({ type: "integer", example: 1 }),
});

export const contractSchema = z
  .object({
    id: z.number().int(),
    number: z.string(),
    customerCode: z.string(),
    customerName: z.string(),
    startDate: calendarDate,
    endDate: calendarDate,
    noticeDays: z.number().int(),
    noticeDeadline: calendarDate.openapi({
      description: "RN-11: endDate minus noticeDays.",
    }),
    status,
    autoRenewal: z.boolean(),
    paymentTermDays: z.array(z.number().int()),
    minimumMonthlyVolumeCents: z.number().int(),
    hasAmendment: z.boolean(),
    documentId: z.number().int().nullable(),
    createdBy: z.object({ id: z.number().int(), name: z.string() }),
    createdAt: z.iso.datetime(),
  })
  .openapi("Contract");

export const contractListSchema = z
  .object({ items: z.array(contractSchema) })
  .openapi("ContractList");

const contractProblem = z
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
  .openapi("ContractProblem");

export function problem(description: string) {
  return {
    description,
    content: { "application/problem+json": { schema: contractProblem } },
  };
}

export const security = [{ bearerAuth: [] }];
const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("Only the manager can access contracts"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "post",
  path: "/contracts",
  tags: ["contracts"],
  summary: "Store a confirmed supply contract",
  security,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createContractBodySchema } },
    },
  },
  responses: {
    201: {
      description: "The stored contract with its notice deadline and state",
      content: { "application/json": { schema: contractSchema } },
    },
    400: problem("A field is missing or invalid"),
    404: problem("The customer code does not exist"),
    409: problem("A contract with this number is already stored"),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/contracts",
  tags: ["contracts"],
  summary: "List contracts by the closest notice deadline",
  security,
  request: { query: contractListQuerySchema },
  responses: {
    200: {
      description: "Contracts ordered by notice deadline, then number",
      content: { "application/json": { schema: contractListSchema } },
    },
    400: problem("A filter is invalid"),
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/contracts/{id}",
  tags: ["contracts"],
  summary: "Read one contract with its notice deadline and state",
  security,
  request: { params: contractIdParamsSchema },
  responses: {
    200: {
      description: "The contract",
      content: { "application/json": { schema: contractSchema } },
    },
    400: problem("The id is not a positive integer"),
    404: problem("The contract does not exist"),
    ...errors,
  },
});
