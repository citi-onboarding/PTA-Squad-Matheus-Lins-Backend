import { Router } from "express";
import type { RequestHandler } from "express";
import type { ZodType } from "zod";

import { requireRole } from "../../shared/http/require-role.js";
import type { HistoryLoadReportService } from "./history-load.report.service.js";
import {
  historyLoadIssuesQuerySchema,
  historyLoadIssuesSchema,
  historyLoadReportSchema,
} from "./history-load.schemas.js";

/** Serialized through the contract; a mismatch is our fault (500). */
function validatedResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error("Invalid history load response.");
  return result.data;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

/**
 * F12 / US-012: the history load report, for the administrator only (RN-16).
 * Row values are returned, never logged.
 */
export function createHistoryLoadRouter({
  service,
  requireAuth,
}: {
  service: HistoryLoadReportService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/report", async (_request, response) => {
    const { files } = await service.report();
    response.json(
      validatedResponse(historyLoadReportSchema, {
        files: files.map((file) => ({
          ...file,
          startedAt: iso(file.startedAt),
          finishedAt: iso(file.finishedAt),
        })),
      }),
    );
  });

  router.get("/issues", async (request, response) => {
    const { page, ...filter } = historyLoadIssuesQuerySchema.parse(
      request.query,
    );
    response.json(
      validatedResponse(
        historyLoadIssuesSchema,
        await service.issues(filter, page),
      ),
    );
  });

  return router;
}
