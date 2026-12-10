import { z } from "zod";

import { openApiRegistry } from "../../shared/http/openapi.js";
import { ISSUE_REASONS } from "./history-load.reasons.js";
import { HISTORY_LOAD_FILES, TREATMENT_ORDER } from "./history-load.report.js";

const FILE = z.enum(HISTORY_LOAD_FILES.map(({ file }) => file));
const TREATMENT = z.enum(
  Object.keys(TREATMENT_ORDER) as [keyof typeof TREATMENT_ORDER],
);
const isoDateTime = z.iso.datetime();

const problemSchema = z.object({
  treatment: TREATMENT,
  reason: z.string(),
  reasonLabel: z.string().openapi({ description: "The reason in Portuguese." }),
  count: z.number().int(),
});

export const historyLoadReportSchema = z
  .object({
    files: z.array(
      z.object({
        file: FILE,
        fileName: z.string(),
        runId: z.number().int(),
        startedAt: isoDateTime,
        finishedAt: isoDateTime.nullable(),
        result: z.string(),
        read: z.number().int(),
        loaded: z.number().int(),
        corrected: z.number().int().openapi({
          description: "Spreadsheet rows with at least one CORRECTED issue.",
        }),
        discarded: z.number().int(),
        pending: z.number().int(),
        byProblem: z.array(problemSchema),
      }),
    ),
  })
  .openapi("HistoryLoadReport", {
    description:
      "The latest history load of each file with the counts the load stored (read = loaded + discarded + pending); files is empty when no load has run (F12, US-012).",
  });

export const historyLoadIssuesQuerySchema = z.object({
  file: FILE.optional(),
  treatment: TREATMENT.optional(),
  reason: z.enum(ISSUE_REASONS).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export const historyLoadIssuesSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.number().int(),
        file: FILE,
        rowNumber: z.number().int(),
        treatment: TREATMENT,
        reason: z.string(),
        reasonLabel: z.string(),
        originalValue: z.string().nullable().openapi({
          description:
            "The value of the field the load stored (not the whole spreadsheet line).",
        }),
        correctedValue: z.string().nullable(),
        rawRow: z.string().nullable().openapi({
          description:
            "The whole spreadsheet row of a pending or discarded issue (CSV line, or the cells joined by ;); null for corrected issues and issues stored before F12 #33.",
        }),
      }),
    ),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  })
  .openapi("HistoryLoadIssues", {
    description:
      "Issues of the history load: pending first, then discarded, then corrected, by file and row, 50 per page.",
  });

const historyLoadProblem = z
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
  .openapi("HistoryLoadProblem");

function problem(description: string) {
  return {
    description,
    content: { "application/problem+json": { schema: historyLoadProblem } },
  };
}

const security = [{ bearerAuth: [] }];
const errors = {
  401: problem("Missing, malformed, unknown, revoked, or expired session"),
  403: problem("Only the administrator can read the history load report"),
  500: problem("An unexpected error occurred"),
};

openApiRegistry.registerPath({
  method: "get",
  path: "/history-load/report",
  tags: ["history-load"],
  summary: "History load report by file (F12, US-012); administrator only",
  security,
  responses: {
    200: {
      description: "The latest run of each file and its problems",
      content: { "application/json": { schema: historyLoadReportSchema } },
    },
    ...errors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/history-load/issues",
  tags: ["history-load"],
  summary:
    "History load issues, filtered and paged (F12, US-012); administrator only",
  security,
  request: { query: historyLoadIssuesQuerySchema },
  responses: {
    200: {
      description: "One page of issues",
      content: { "application/json": { schema: historyLoadIssuesSchema } },
    },
    400: problem(
      "A file, treatment, or reason outside the lists, or an invalid page",
    ),
    ...errors,
  },
});
