import type { HistoryLoadOutcome } from "./history-load.service.js";

/**
 * The lines `pnpm load:history` prints: counts, the failing file, or the ERP
 * sync state. Never a row content, company name, or CNPJ (RN-16).
 */
export function formatOutcome(outcome: HistoryLoadOutcome): string[] {
  switch (outcome.status) {
    case "completed":
      return outcome.results.map(
        ({ entity, counts }) =>
          `${entity}: read ${String(counts.read)}, loaded ${String(counts.loaded)}, discarded ${String(counts.discarded)}, pending ${String(counts.pending)}`,
      );
    case "failed":
      return [`${outcome.entity}: FAILURE — ${outcome.error}`];
    case "erp-sync-required":
      return [
        `stopped: a successful ERP sync of ${outcome.missing.join(" and ")} is required first`,
      ];
    case "erp-sync-running":
      return [
        "stopped: an ERP sync is running; run the history load after it ends",
      ];
  }
}
