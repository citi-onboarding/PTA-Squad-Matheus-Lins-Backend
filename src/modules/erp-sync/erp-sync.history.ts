import type {
  SyncHistoryRepository,
  SyncHistoryRun,
} from "./erp-sync.repository.js";

export const SYNC_HISTORY_PAGE_SIZE = 50;

const publicErrors = new Set([
  "rate limited",
  "stale run",
  "skipped: customers sync failed",
  "erp error: network",
  "erp error: timeout",
  "erp error: malformed",
]);

function safeRunError({
  error,
  itemsRead,
  itemsRejected,
}: SyncHistoryRun): string | null {
  if (error === null) return null;
  const rejectionSummary = `too many rejected records: ${String(itemsRejected)}/${String(itemsRead)}`;
  const httpError = /^erp error: http [45][0-9]{2}$/.exec(error)?.[0];
  if (
    publicErrors.has(error) ||
    error === rejectionSummary ||
    error === httpError
  )
    return error;
  return "Synchronization failed.";
}

export async function getSyncHistory(
  repository: SyncHistoryRepository,
  page: number,
) {
  const { runs, totalItems } = await repository.listSyncHistory(
    page,
    SYNC_HISTORY_PAGE_SIZE,
  );
  return {
    items: runs.map((run) => ({
      type: run.type,
      entity: run.entity,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      result: run.result,
      itemsRead: run.itemsRead,
      itemsRejected: run.itemsRejected,
      error: safeRunError(run),
    })),
    page,
    pageSize: SYNC_HISTORY_PAGE_SIZE,
    totalItems,
  };
}
