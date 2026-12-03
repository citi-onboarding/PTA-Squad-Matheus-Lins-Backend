import type {
  HistoryLoadOutcome,
  HistoryLoadService,
} from "./history-load.service.js";

/** What `pnpm load:history` prints and the exit code it ends with. */
export interface CommandResult {
  lines: string[];
  exitCode: 0 | 1;
}

/**
 * Runs the load for the command. Any unexpected error, such as a database
 * error that may render the values it tried to write, becomes only
 * `history load failed` (RN-16).
 */
export async function runHistoryLoad(
  service: Pick<HistoryLoadService, "run">,
): Promise<CommandResult> {
  let outcome: HistoryLoadOutcome;
  try {
    outcome = await service.run();
  } catch {
    return { lines: ["history load failed"], exitCode: 1 };
  }
  return {
    lines: formatOutcome(outcome),
    exitCode: outcome.status === "completed" ? 0 : 1,
  };
}

/** Integer cents as Brazilian reais, `R$ 1.234,56` (RN-13), with a plain space. */
function formatReais(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const reais = String(Math.floor(absolute / 100)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ".",
  );
  const centavos = String(absolute % 100).padStart(2, "0");
  return `${sign}R$ ${reais},${centavos}`;
}

/**
 * The lines `pnpm load:history` prints: counts, the failing file, or the ERP
 * sync state. Never a row content, company name, or CNPJ (RN-16).
 */
/** `a`, `a and b`, or `a, b, and c`. */
function listOf(items: readonly string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1) ?? ""}`;
}

export function formatOutcome(outcome: HistoryLoadOutcome): string[] {
  switch (outcome.status) {
    case "completed":
      return outcome.results.map(
        ({ entity, counts, salesTotalCents }) =>
          `${entity}: read ${String(counts.read)}, loaded ${String(counts.loaded)}, discarded ${String(counts.discarded)}, pending ${String(counts.pending)}` +
          (salesTotalCents === undefined
            ? ""
            : `, sales ${formatReais(salesTotalCents)}`),
      );
    case "failed":
      return [`${outcome.entity}: FAILURE — ${outcome.error}`];
    case "erp-sync-required":
      return [
        `stopped: a successful ERP sync of ${listOf(outcome.missing)} is required first`,
      ];
    case "erp-sync-running":
      return [
        "stopped: an ERP sync is running; run the history load after it ends",
      ];
  }
}
