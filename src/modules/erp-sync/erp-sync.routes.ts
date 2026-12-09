import { Router } from "express";
import type { RequestHandler } from "express";

import { requireRole } from "../../shared/http/require-role.js";
import { getSyncHistory } from "./erp-sync.history.js";
import type { SyncHistoryRepository } from "./erp-sync.repository.js";
import {
  syncHistoryQuerySchema,
  syncHistorySchema,
  syncStatusSchema,
} from "./erp-sync.schemas.js";
import { getSyncStatus } from "./erp-sync.status.js";
import type {
  EntitySyncStatus,
  SyncStatusRepository,
} from "./erp-sync.status.js";

export interface ErpSyncRouterDependencies {
  repository: SyncStatusRepository;
  requireAuth: RequestHandler;
}

function serialize({
  lastSuccessAt,
  lastAttemptAt,
  lastResult,
}: EntitySyncStatus) {
  return {
    lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
    lastAttemptAt: lastAttemptAt?.toISOString() ?? null,
    lastResult,
  };
}

/** `GET /status` for any signed-in role; mounted under `/sync` by the app. */
export function createErpSyncRouter({
  repository,
  requireAuth,
}: ErpSyncRouterDependencies): Router {
  const router = Router();

  router.get("/status", requireAuth, async (_request, response) => {
    const status = await getSyncStatus(repository);
    response.json(
      syncStatusSchema.parse({
        customers: serialize(status.customers),
        products: serialize(status.products),
        receivables: serialize(status.receivables),
      }),
    );
  });

  return router;
}

export function createErpSyncHistoryRouter(
  repository: SyncHistoryRepository,
  requireAuth: RequestHandler,
): Router {
  const router = Router();
  router.get(
    "/runs",
    requireAuth,
    requireRole("ADMIN"),
    async (request, response) => {
      const { page } = syncHistoryQuerySchema.parse(request.query);
      const result = syncHistorySchema.safeParse(
        await getSyncHistory(repository, page),
      );
      if (!result.success)
        throw new Error("Invalid synchronization history response.");
      response.json(result.data);
    },
  );
  return router;
}
