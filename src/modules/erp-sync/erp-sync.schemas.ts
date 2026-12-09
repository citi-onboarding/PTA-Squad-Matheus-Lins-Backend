import { openApiRegistry } from "../../shared/http/openapi.js";
import { z } from "../../shared/http/openapi-zod.js";
import { problemResponse } from "../../shared/http/problem.schemas.js";
import { SYNC_HISTORY_PAGE_SIZE } from "./erp-sync.history.js";

export const entitySyncStatusSchema = z
  .object({
    lastSuccessAt: z.iso.datetime().nullable().openapi({
      description: "End of the last successful run of this entity, or null.",
    }),
    lastAttemptAt: z.iso.datetime().nullable().openapi({
      description: "Start of the last run of this entity, whatever its result.",
    }),
    lastResult: z.enum(["SUCCESS", "FAILURE", "RUNNING"]).nullable(),
  })
  .strict()
  .openapi("EntitySyncStatus");

export const syncStatusSchema = z
  .object({
    customers: entitySyncStatusSchema,
    products: entitySyncStatusSchema,
    receivables: entitySyncStatusSchema,
  })
  .strict()
  .openapi("SyncStatus");

openApiRegistry.registerPath({
  method: "get",
  path: "/sync/status",
  tags: ["sync"],
  summary: "When the ERP data was last synchronized",
  description:
    'For "Dados do ERP de [data e hora]" on every screen (US-002). Any signed-in role.',
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description:
        "Synchronization status of customers, products, and receivables",
      content: { "application/json": { schema: syncStatusSchema } },
    },
    401: { description: "Missing, unknown, revoked, or expired token" },
  },
});

export const syncHistoryQuerySchema = z.strictObject(
  {
    page: z
      .preprocess(
        (value) =>
          typeof value === "string" && /^[0-9]+$/.test(value)
            ? Number(value)
            : value,
        z.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
      )
      .openapi({ description: "One-based page number in decimal notation." }),
  },
  { error: "Unsupported pagination parameters." },
);

const syncHistoryItemSchema = z
  .strictObject({
    type: z.literal("ERP_SYNC"),
    entity: z.string(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    result: z.enum(["RUNNING", "SUCCESS", "FAILURE"]),
    itemsRead: z.number().int(),
    itemsRejected: z.number().int(),
    error: z.string().nullable(),
  })
  .openapi("SyncRunHistoryItem");

export const syncHistorySchema = z
  .strictObject({
    items: z.array(syncHistoryItemSchema).max(SYNC_HISTORY_PAGE_SIZE),
    page: z.number().int().positive(),
    pageSize: z.literal(SYNC_HISTORY_PAGE_SIZE),
    totalItems: z.number().int().nonnegative(),
  })
  .openapi("SyncRunHistory");

openApiRegistry.registerPath({
  method: "get",
  path: "/sync/runs",
  tags: ["sync"],
  summary: "Read synchronization history as an administrator",
  security: [{ bearerAuth: [] }],
  request: { query: syncHistoryQuerySchema },
  responses: {
    200: {
      description: "Paginated ERP synchronization attempts",
      content: { "application/json": { schema: syncHistorySchema } },
    },
    400: problemResponse("Invalid pagination parameters"),
    401: problemResponse("Missing, invalid, expired, or revoked session"),
    403: problemResponse("Administrator access is required"),
    500: problemResponse("An unexpected error occurred"),
  },
});
