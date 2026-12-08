import {
  AgentStepKind,
  DocumentStatus,
  DocumentType,
} from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";

export const MAX_DOCUMENT_BYTES = 10_485_760;

/** The client's file name: trimmed, at most 255 characters, never blank. */
export const uploadedFileNameSchema = z
  .string()
  .trim()
  .transform((name) => name.slice(0, 255) || "document.pdf");

export const documentParamsSchema = z.object({
  id: z.coerce
    .number()
    .int()
    .positive()
    .openapi({ description: "Document id." }),
});

const personSchema = z
  .object({ id: z.number().int(), name: z.string() })
  .openapi("DocumentPerson");

const isoDateTime = z.iso.datetime();

export const documentSummarySchema = z
  .object({
    id: z.number().int(),
    fileName: z.string(),
    sizeBytes: z.number().int(),
    status: z.enum(DocumentStatus),
    type: z.enum(DocumentType).nullable(),
    customerCode: z.string().nullable(),
    uploadedAt: isoDateTime,
    uploadedBy: personSchema,
  })
  .openapi("DocumentSummary");

export const documentListSchema = z
  .object({ items: z.array(documentSummarySchema) })
  .openapi("DocumentList");

const agentStepSchema = z
  .object({
    position: z.number().int(),
    kind: z.enum(AgentStepKind),
    tool: z.string().nullable(),
    inputSummary: z.string(),
    outputSummary: z.string(),
    at: isoDateTime,
  })
  .openapi("AgentStep");

const agentRunSchema = z
  .object({
    id: z.number().int(),
    model: z.string(),
    startedAt: isoDateTime,
    finishedAt: isoDateTime.nullable(),
    durationMs: z.number().int().nullable().openapi({
      description: "Milliseconds from start to end; null while running.",
    }),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
    estimatedCostMicroUsd: z.number().int().openapi({
      description: "Estimated AI cost in micro-dollars (US$ 0.000001).",
    }),
    result: z.record(z.string(), z.unknown()).nullable().openapi({
      description: "The validated agent answer; null when the run failed.",
    }),
    error: z.string().nullable(),
    steps: z.array(agentStepSchema),
  })
  .openapi("AgentRun");

const outsidePortfolio = z.boolean().openapi({
  description:
    "True when the customer is outside the reader's portfolio; always false for the manager (ADR 0015).",
});

const documentCustomerSchema = z
  .object({
    code: z.string(),
    legalName: z.string(),
    cnpj: z.string(),
    outsidePortfolio,
    seller: z.object({ code: z.string(), name: z.string().nullable() }),
  })
  .openapi("DocumentCustomer", {
    description:
      "The document's customer, identification only: never credit data (F18, US-018, ADR 0015).",
  });

const documentCustomerOptionSchema = z
  .object({
    code: z.string(),
    legalName: z.string(),
    cnpj: z.string(),
    motivo: z.string().openapi({
      description:
        "Why the customer was offered, in Brazilian Portuguese (field name set by task #17).",
    }),
    outsidePortfolio,
  })
  .openapi("DocumentCustomerOption");

export const documentDetailSchema = documentSummarySchema
  .extend({
    confirmedBy: personSchema.nullable().openapi({
      description: "Who chose the customer among the options, or null.",
    }),
    confirmedAt: isoDateTime.nullable(),
    typeReason: z.string().nullable().openapi({
      description: "Why the document has its type, in Brazilian Portuguese.",
    }),
    customer: documentCustomerSchema.nullable(),
    customerOptions: z.array(documentCustomerOptionSchema).max(5).openapi({
      description:
        "The candidate customers of the latest finished run, at most 5; a name never chooses the customer.",
    }),
    runs: z.array(agentRunSchema),
  })
  .openapi("DocumentDetail");

export const documentCustomerChoiceSchema = z
  .object({
    customerCode: z.string().trim().min(1).max(40).openapi({
      description: "One of the codes in customerOptions.",
    }),
  })
  .openapi("DocumentCustomerChoice");

export const documentCreatedSchema = z
  .object({ id: z.number().int(), status: z.literal("RECEIVED") })
  .openapi("DocumentCreated");

const documentUploadSchema = z
  .object({
    file: z.string().openapi({
      type: "string",
      format: "binary",
      description: "One PDF (application/pdf), at most 10 MB.",
    }),
  })
  .openapi("DocumentUpload");

const documentProblem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
  })
  .openapi("DocumentProblem");

const problem = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: documentProblem } },
});

const security = [{ bearerAuth: [] }];
const roles = "Finance and administrators cannot use documents";

openApiRegistry.registerPath({
  method: "post",
  path: "/documents",
  tags: ["documents"],
  summary:
    "Upload one PDF for triage; the agent runs after the answer (F23, US-018)",
  security,
  request: {
    body: {
      content: { "multipart/form-data": { schema: documentUploadSchema } },
    },
  },
  responses: {
    201: {
      description: "The document was stored with status RECEIVED",
      content: { "application/json": { schema: documentCreatedSchema } },
    },
    400: problem("No file, not a PDF, or larger than 10 MB; nothing stored"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/documents",
  tags: ["documents"],
  summary:
    "List the visible documents, newest first: a seller's own, every document for the manager",
  security,
  responses: {
    200: {
      description: "The documents, possibly none",
      content: { "application/json": { schema: documentListSchema } },
    },
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/documents/{id}",
  tags: ["documents"],
  summary:
    "Read a document with the steps, result, duration, and cost of every agent run",
  security,
  request: { params: documentParamsSchema },
  responses: {
    200: {
      description: "The document and its agent runs",
      content: { "application/json": { schema: documentDetailSchema } },
    },
    400: problem("Invalid id"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
    404: problem("The document does not exist or another seller uploaded it"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/documents/{id}/file",
  tags: ["documents"],
  summary:
    "Download the stored PDF, inline and never cached by shared caches (F18, US-018)",
  security,
  request: { params: documentParamsSchema },
  responses: {
    200: {
      description: "The PDF exactly as uploaded, in any document status",
      content: {
        "application/pdf": {
          schema: z.string().openapi({ type: "string", format: "binary" }),
        },
      },
    },
    400: problem("Invalid id"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
    404: problem("The document does not exist or another seller uploaded it"),
  },
});

openApiRegistry.registerPath({
  method: "patch",
  path: "/documents/{id}/customer",
  tags: ["documents"],
  summary:
    "Choose the document's customer among the triage options (F18, US-018)",
  security,
  request: {
    params: documentParamsSchema,
    body: {
      content: {
        "application/json": { schema: documentCustomerChoiceSchema },
      },
    },
  },
  responses: {
    200: {
      description: "The document with the chosen customer and who chose it",
      content: { "application/json": { schema: documentDetailSchema } },
    },
    400: problem("Invalid id or body"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
    404: problem("The document does not exist or another seller uploaded it"),
    409: problem("The document already has a customer"),
    422: problem("The customer code is not among the document's options"),
  },
});
