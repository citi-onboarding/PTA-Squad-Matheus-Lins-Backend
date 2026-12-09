import { reasonLabel } from "./history-load.reasons.js";
import { HISTORY_LOAD_FILES, sortProblems } from "./history-load.report.js";
import type { ReportProblem } from "./history-load.report.js";
import type {
  HistoryLoadReportRepository,
  IssueFilter,
} from "./history-load.report.repository.js";

export const ISSUES_PAGE_SIZE = 50;

export interface FileReport {
  file: (typeof HISTORY_LOAD_FILES)[number]["file"];
  fileName: string;
  runId: number;
  startedAt: Date;
  finishedAt: Date | null;
  result: string;
  read: number;
  loaded: number;
  corrected: number;
  discarded: number;
  pending: number;
  byProblem: ReportProblem[];
}

/** The administrator's read-only view of the history load (F12, US-012). */
export class HistoryLoadReportService {
  constructor(private readonly repository: HistoryLoadReportRepository) {}

  async report(): Promise<{ files: FileReport[] }> {
    const [runs, corrected, problems] = await Promise.all([
      this.repository.latestRuns(),
      this.repository.correctedRows(),
      this.repository.problemCounts(),
    ]);
    const files: FileReport[] = [];
    for (const { file, entity, fileName } of HISTORY_LOAD_FILES) {
      const run = runs.find((candidate) => candidate.entity === entity);
      if (!run) continue;
      files.push({
        file,
        fileName,
        runId: run.id,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        result: run.result,
        read: run.read,
        loaded: run.loaded,
        corrected: corrected.get(file) ?? 0,
        discarded: run.discarded,
        pending: run.pending,
        byProblem: sortProblems(
          problems.filter((problem) => problem.file === file),
        ),
      });
    }
    return { files };
  }

  async issues(filter: IssueFilter, page: number) {
    const { items, total } = await this.repository.listIssues(filter, {
      offset: (page - 1) * ISSUES_PAGE_SIZE,
      limit: ISSUES_PAGE_SIZE,
    });
    return {
      items: items.map((item) => ({
        ...item,
        reasonLabel: reasonLabel(item.reason),
      })),
      page,
      pageSize: ISSUES_PAGE_SIZE,
      total,
    };
  }
}
