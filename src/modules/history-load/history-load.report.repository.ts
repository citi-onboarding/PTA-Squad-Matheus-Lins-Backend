import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import type {
  HistoryLoadFile,
  IssueTreatment,
  SyncRunResult,
} from "../../shared/database/generated/enums.js";

/** The latest history-load run of one file (F12, design D2). */
export interface LatestRun {
  entity: string;
  id: number;
  startedAt: Date;
  finishedAt: Date | null;
  result: SyncRunResult;
  read: number;
  loaded: number;
  discarded: number;
  pending: number;
}

export interface FileProblemCount {
  file: HistoryLoadFile;
  treatment: IssueTreatment;
  reason: string;
  count: number;
}

export interface IssueFilter {
  file?: HistoryLoadFile | undefined;
  treatment?: IssueTreatment | undefined;
  reason?: string | undefined;
}

export interface IssueRow {
  id: number;
  file: HistoryLoadFile;
  rowNumber: number;
  treatment: IssueTreatment;
  reason: string;
  originalValue: string | null;
  correctedValue: string | null;
  rawRow: string | null;
}

/** Read-only queries of the history load record (F12, US-012). */
export interface HistoryLoadReportRepository {
  latestRuns(): Promise<LatestRun[]>;
  /** Distinct spreadsheet rows with a CORRECTED issue, per file. */
  correctedRows(): Promise<Map<HistoryLoadFile, number>>;
  problemCounts(): Promise<FileProblemCount[]>;
  /** Pending first, then discarded, then corrected, by file and row (design D4). */
  listIssues(
    filter: IssueFilter,
    page: { offset: number; limit: number },
  ): Promise<{ items: IssueRow[]; total: number }>;
}

export class PrismaHistoryLoadReportRepository implements HistoryLoadReportRepository {
  constructor(private readonly database: Database) {}

  async latestRuns(): Promise<LatestRun[]> {
    const runs = await this.database.syncRun.findMany({
      where: { type: "HISTORY_LOAD" },
      orderBy: { id: "desc" },
      select: {
        id: true,
        entity: true,
        startedAt: true,
        finishedAt: true,
        result: true,
        itemsRead: true,
        itemsLoaded: true,
        itemsDiscarded: true,
        itemsPending: true,
      },
    });
    const latest = new Map<string, LatestRun>();
    for (const run of runs)
      if (!latest.has(run.entity))
        latest.set(run.entity, {
          entity: run.entity,
          id: run.id,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          result: run.result,
          read: run.itemsRead,
          loaded: run.itemsLoaded ?? 0,
          discarded: run.itemsDiscarded ?? 0,
          pending: run.itemsPending ?? 0,
        });
    return [...latest.values()];
  }

  async correctedRows(): Promise<Map<HistoryLoadFile, number>> {
    const rows = await this.database.$queryRaw<
      { file: HistoryLoadFile; rows: number }[]
    >`SELECT "file", COUNT(DISTINCT "rowNumber")::int AS "rows"
        FROM "HistoryLoadIssue"
       WHERE "treatment" = 'CORRECTED'
       GROUP BY "file"`;
    return new Map(rows.map(({ file, rows: count }) => [file, count]));
  }

  async problemCounts(): Promise<FileProblemCount[]> {
    const groups = await this.database.historyLoadIssue.groupBy({
      by: ["file", "treatment", "reason"],
      _count: { _all: true },
    });
    return groups.map((group) => ({
      file: group.file,
      treatment: group.treatment,
      reason: group.reason,
      count: group._count._all,
    }));
  }

  async listIssues(
    filter: IssueFilter,
    page: { offset: number; limit: number },
  ): Promise<{ items: IssueRow[]; total: number }> {
    const conditions: Prisma.Sql[] = [];
    if (filter.file)
      conditions.push(Prisma.sql`"file" = ${filter.file}::"HistoryLoadFile"`);
    if (filter.treatment)
      conditions.push(
        Prisma.sql`"treatment" = ${filter.treatment}::"IssueTreatment"`,
      );
    if (filter.reason) conditions.push(Prisma.sql`"reason" = ${filter.reason}`);
    const where =
      conditions.length === 0
        ? Prisma.empty
        : Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`;
    const [items, [counted]] = await Promise.all([
      this.database.$queryRaw<IssueRow[]>`
        SELECT "id", "file", "rowNumber", "treatment", "reason",
               "originalValue", "correctedValue", "rawRow"
          FROM "HistoryLoadIssue"
          ${where}
         ORDER BY CASE "treatment"
                    WHEN 'PENDING' THEN 0
                    WHEN 'DISCARDED' THEN 1
                    ELSE 2
                  END,
                  "file"::text, "rowNumber", "id"
         LIMIT ${page.limit} OFFSET ${page.offset}`,
      this.database.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS "total" FROM "HistoryLoadIssue" ${where}`,
    ]);
    return { items, total: counted?.total ?? 0 };
  }
}
