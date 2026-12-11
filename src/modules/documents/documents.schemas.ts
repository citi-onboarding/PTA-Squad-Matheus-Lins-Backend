import {
  AgentStepKind,
  DocumentStatus,
  DocumentType,
} from "../../shared/database/generated/enums.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { OTHER_SUMMARY_MAX } from "./documents.view.js";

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

const proposalSourceSchema = z.object({
  page: z.number(),
  text: z.string(),
});

const orderProposalSchema = z
  .object({
    customerCode: z.string().nullable(),
    items: z.array(
      z.object({
        productCode: z.string().nullable(),
        description: z.string(),
        quantity: z.number().int().nullable(),
        unit: z.string(),
        printedUnit: z.string().nullable().openapi({
          description:
            "The original unit extracted from the PDF, or null when absent.",
        }),
        printedPriceCents: z.number().nullable(),
        printedPriceInErpUnitCents: z.number().int().nullable().openapi({
          description:
            "The printed price in the linked product's ERP unit (a price per metre times the roll length), or null when the price, the product or comparable units are missing.",
        }),
        metresPerRoll: z.number().int().nullable().openapi({
          description:
            "The roll length in metres used to convert a price per metre to a price per roll, or null when no conversion applies.",
        }),
        erpPriceCents: z.number().int().nullable().openapi({
          description:
            "The linked product's synchronized ERP table price in cents at read time, or null when unavailable.",
        }),
        priceDifferenceCents: z.number().int().nullable().openapi({
          description:
            "printedPriceInErpUnitCents minus erpPriceCents, or null when either is missing. A nonzero value is the PRICE_DIFFERS alert of the item.",
        }),
        source: proposalSourceSchema,
        needsReview: z.boolean(),
        reviewReason: z.string().nullable(),
      }),
    ),
    alerts: z.array(
      z.object({
        kind: z.enum([
          "CUSTOMER_NOT_ACTIVE",
          "CREDIT_LIMIT_EXCEEDED",
          "OVERDUE_RECEIVABLES",
          "PRODUCT_INACTIVE",
          "PRICE_DIFFERS",
          "DUPLICATE_PRODUCT",
        ]),
        message: z.string(),
        productCode: z.string().nullable(),
      }),
    ),
    totalCents: z.number().int().openapi({
      description: "The proposed quantities at the ERP list price (RN-05).",
    }),
    printedTotalCents: z.number().int().nullable().openapi({
      description:
        "The sum of original PDF quantities times printed unit prices, rounded to cents, or null when any printed price or positive printed quantity is missing.",
    }),
  })
  .openapi("OrderProposal", {
    description:
      "An order document's lines linked to the catalog, with the alerts the portal computes when the document is read (F19, US-019).",
  });

const fieldReviewSchema = z.object({
  source: z.object({ page: z.number(), text: z.string() }).nullable(),
  needsReview: z.boolean(),
  reviewReason: z.string().nullable(),
});

const contractProposalSchema = z
  .object({
    number: z.string().nullable(),
    customerCode: z.string().nullable(),
    startDate: z.string().nullable().openapi({ format: "date" }),
    endDate: z.string().nullable().openapi({ format: "date" }),
    endDateComputed: z.boolean().openapi({
      description:
        "True when the portal computed the end from a term in months (start + N months − 1 day).",
    }),
    noticeDays: z.number().int().nullable(),
    autoRenewal: z.boolean().nullable(),
    paymentTermDays: z.array(z.number().int()).nullable(),
    minimumMonthlyVolumeCents: z.number().int().nullable(),
    hasAmendment: z.boolean(),
    fields: z.object({
      number: fieldReviewSchema,
      customerCode: fieldReviewSchema,
      startDate: fieldReviewSchema,
      endDate: fieldReviewSchema,
      noticeDays: fieldReviewSchema,
      autoRenewal: fieldReviewSchema,
      paymentTermDays: fieldReviewSchema,
      minimumMonthlyVolumeCents: fieldReviewSchema,
    }),
  })
  .openapi("ContractProposal", {
    description:
      "A contract document's terms with the fields of POST /contracts; a field not found or invalid is null and marked for review (F20, US-020).",
  });

const forwardDestination = z.enum(["FINANCE", "MANAGER"]);

/** F24 #41: the single forward of an OTHER document. */
export const documentForwardedSchema = z
  .object({
    to: forwardDestination,
    byName: z.string(),
    at: isoDateTime,
  })
  .openapi("DocumentForwarded");

/** F24 #41: the out-of-standard block of a DONE OTHER document. */
const otherDocumentSchema = z
  .object({
    summary: z.string().max(OTHER_SUMMARY_MAX).openapi({
      description:
        "The triage summary, at most 300 characters; a longer stored summary ends with an ellipsis.",
    }),
    suggestion: z
      .object({ to: forwardDestination, reason: z.string() })
      .nullable()
      .openapi({
        description:
          "The destination the triage suggested, or null when the run stored none.",
      }),
    forwarded: documentForwardedSchema.nullable(),
  })
  .openapi("OtherDocument");

export const documentDetailSchema = documentSummarySchema
  .extend({
    confirmedBy: personSchema.nullable().openapi({
      description: "Who chose the customer among the options, or null.",
    }),
    confirmedAt: isoDateTime.nullable(),
    orderId: z.number().int().nullable().openapi({
      description:
        "The order the document was confirmed into, or null; null again if that draft was removed (F19, US-019).",
    }),
    orderConfirmedBy: personSchema.nullable().openapi({
      description: "Who confirmed the order proposal, or null.",
    }),
    orderConfirmedAt: isoDateTime.nullable().openapi({
      description:
        "When the order proposal was confirmed; a document becomes an order only once (PM, 2026-12-08).",
    }),
    typeReason: z.string().nullable().openapi({
      description: "Why the document has its type, in Brazilian Portuguese.",
    }),
    customer: documentCustomerSchema.nullable(),
    customerOptions: z.array(documentCustomerOptionSchema).max(5).openapi({
      description:
        "The candidate customers of the latest finished run, at most 5; a name never chooses the customer.",
    }),
    proposal: orderProposalSchema.nullable().openapi({
      description: "The order proposal of an order document, or null.",
    }),
    contractProposal: contractProposalSchema.nullable().openapi({
      description:
        "The contract proposal of a contract document, or null; null for a seller when the customer is in another portfolio.",
    }),
    other: otherDocumentSchema.nullable().openapi({
      description:
        "The out-of-standard block of a DONE OTHER document, or null (F24, US-024).",
    }),
    runs: z.array(agentRunSchema),
  })
  .openapi("DocumentDetail");

/** F24 #41: the body of POST /documents/:id/forward. */
export const documentForwardBodySchema = z
  .object({
    to: forwardDestination,
    note: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((note) => (note?.length ? note : null))
      .openapi({
        description:
          "Optional, at most 500 characters; a blank note is no note.",
      }),
  })
  .openapi("DocumentForward");

/** F24 #41: GET /documents/inbox. */
export const documentInboxSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.number().int(),
        fileName: z.string(),
        summary: z.string().max(OTHER_SUMMARY_MAX),
        forwardedByName: z.string(),
        forwardedAt: isoDateTime,
        note: z.string().nullable(),
      }),
    ),
  })
  .openapi("DocumentInbox");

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
    403: problem("Administrators cannot read documents"),
    404: problem(
      "The document does not exist, another seller uploaded it, or, for finance, it was not forwarded to FINANCE",
    ),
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
    403: problem("Administrators cannot read documents"),
    404: problem(
      "The document does not exist, another seller uploaded it, or, for finance, it was not forwarded to FINANCE",
    ),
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

export const orderConfirmationSchema = z
  .object({
    items: z
      .array(
        z.object({
          productCode: z.string().trim().min(1).max(40).nullable(),
          quantity: z.number().nullable(),
        }),
      )
      .min(1)
      .max(200)
      .openapi({
        description:
          "The proposal as the seller corrected it; an item without a product or a quantity is still for review (422).",
      }),
  })
  .openapi("OrderConfirmation");

export const confirmedOrderSchema = z
  .object({
    completedExisting: z.boolean().openapi({
      description:
        "True when the items were added to the user's existing draft for the customer.",
    }),
    order: z.object({
      id: z.number().int(),
      status: z.string(),
      source: z.string(),
      customerCode: z.string(),
      totalCents: z.number().int(),
      items: z.array(
        z.object({
          productCode: z.string(),
          description: z.string(),
          unit: z.string(),
          quantity: z.number().int(),
          unitPriceCents: z.number().int(),
          subtotalCents: z.number().int(),
          documentId: z.number().int().nullable().openapi({
            description:
              "The document that brought the product into the draft, or null.",
          }),
        }),
      ),
    }),
  })
  .openapi("ConfirmedOrder");

openApiRegistry.registerPath({
  method: "post",
  path: "/documents/{id}/order-draft",
  tags: ["documents"],
  summary:
    "Turn an order document's proposal into a draft order (F19, US-019); nothing is sent to the ERP",
  security,
  request: {
    params: documentParamsSchema,
    body: {
      content: { "application/json": { schema: orderConfirmationSchema } },
    },
  },
  responses: {
    200: {
      description: "The created or completed draft order",
      content: { "application/json": { schema: confirmedOrderSchema } },
    },
    400: problem("Invalid id or body"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
    404: problem(
      "The document does not exist, another seller uploaded it, or its customer is outside the seller's portfolio",
    ),
    409: problem(
      "The document is not an order, has no customer, or was already confirmed",
    ),
    422: problem(
      "An item is still for review, a quantity is not a positive integer, a product is inactive or unknown, more than 50 products, or the customer is not active",
    ),
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/documents/{id}/forward",
  tags: ["documents"],
  summary:
    "Forward an out-of-standard document to finance or the manager, once (F24, US-024)",
  security,
  request: {
    params: documentParamsSchema,
    body: {
      content: { "application/json": { schema: documentForwardBodySchema } },
    },
  },
  responses: {
    201: {
      description: "The forward: destination, who forwarded, and when",
      content: { "application/json": { schema: documentForwardedSchema } },
    },
    400: problem("Invalid id, destination, or note"),
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem(roles),
    404: problem("The document does not exist or another seller uploaded it"),
    409: problem(
      "The document is not a finished OTHER document, or was already forwarded",
    ),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/documents/inbox",
  tags: ["documents"],
  summary:
    "The documents forwarded to the reader: finance or the manager, newest first (F24, US-024)",
  security,
  responses: {
    200: {
      description: "The reader's inbox",
      content: { "application/json": { schema: documentInboxSchema } },
    },
    401: problem("Missing, unknown, revoked, or expired session"),
    403: problem("Only finance and the manager have an inbox"),
  },
});
