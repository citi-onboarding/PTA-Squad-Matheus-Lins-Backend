import { LEGACY_FILES } from "./history-load.readers.js";
import { reasonLabel } from "./history-load.reasons.js";
import type { HistoryLoadEntity } from "./history-load.repository.js";
import type { IssueTreatment } from "./history-load.types.js";

/** Issues of one treatment and reason in one file. */
export interface ProblemCount {
  treatment: IssueTreatment;
  reason: string;
  count: number;
}

/** A problem as the report shows it, with its Portuguese label. */
export interface ReportProblem extends ProblemCount {
  reasonLabel: string;
}

/** Pending first, then discarded, then corrected (F12, US-012). */
export const TREATMENT_ORDER: Readonly<Record<IssueTreatment, number>> = {
  PENDING: 0,
  DISCARDED: 1,
  CORRECTED: 2,
};

/**
 * The problems of a file: pending first, then discarded, then corrected; within
 * a treatment the most frequent first, then by reason (F12, US-012).
 */
export function sortProblems(
  problems: readonly ProblemCount[],
): ReportProblem[] {
  return [...problems]
    .sort(
      (a, b) =>
        TREATMENT_ORDER[a.treatment] - TREATMENT_ORDER[b.treatment] ||
        b.count - a.count ||
        a.reason.localeCompare(b.reason),
    )
    .map((problem) => ({
      ...problem,
      reasonLabel: reasonLabel(problem.reason),
    }));
}

/** The three files, in the order the report shows them. */
export const HISTORY_LOAD_FILES = [
  {
    file: "CUSTOMERS",
    entity: "legacy-customers",
    fileName: LEGACY_FILES.customers,
  },
  { file: "ORDERS", entity: "legacy-orders", fileName: LEGACY_FILES.orders },
  {
    file: "RECEIVABLES",
    entity: "legacy-receivables",
    fileName: LEGACY_FILES.receivables,
  },
] as const satisfies readonly {
  file: string;
  entity: HistoryLoadEntity;
  fileName: string;
}[];
