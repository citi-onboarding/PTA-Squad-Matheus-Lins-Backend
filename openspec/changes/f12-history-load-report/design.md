## Context

See `proposal.md` for the motivation. The load (F11) writes, per file, a
`SyncRun` (`type` `HISTORY_LOAD`, `entity` `legacy-customers`, `legacy-orders`,
or `legacy-receivables`, with `itemsRead`, `itemsLoaded`, `itemsDiscarded`, and
`itemsPending`) and the file's `HistoryLoadIssue` rows (`file`, `rowNumber`,
`treatment`, `reason`, `originalValue`, `correctedValue`, unique per file, row,
and reason). Reason codes are the `IssueReason` type in
`history-load.types.ts`. `requireRole` already guards routes by role.

## Goals / Non-Goals

**Goals:** two read-only routes inside the history-load module and one
translation table.

**Non-Goals:** any change to the load or its tables; the screen.

## Decisions

### D1. Routes in the history-load module

`history-load.report.ts` (pure: grouping, ordering, labels),
`history-load.report.repository.ts` (Prisma reads), and
`history-load.routes.ts` with `requireRole("ADMIN")`, wired in `create-app.ts`
like the other modules. No other module is imported.

### D2. Counts as stored

`read`, `loaded`, `discarded`, and `pending` come from the latest run of the
file (highest `id` of the entity), never recomputed. `corrected` counts the
distinct rows of the file with a `CORRECTED` issue, since the run does not
store it. Issues belong to the file, not to a run: the load replaces them on
each run, so they always describe the latest run.

### D3. One translation table

`history-load.reasons.ts` maps every `IssueReason` to a label with a
`Record<IssueReason, string>`, so the compiler rejects a missing code; a test
also checks every code against the table and that labels are not empty. A
stored reason outside the table (an older code) is shown with the code itself
as its label rather than failing.

### D4. Order and paging in the database

`ORDER BY` a `CASE` on treatment (PENDING, DISCARDED, CORRECTED), then file,
then row, with `LIMIT 50 OFFSET (page − 1) × 50` and a `count`. Prisma cannot
order by a custom enum order, so the repository runs the query with
`$queryRaw` using bound parameters.

Alternative rejected: reading every issue and sorting in memory. The real load
has thousands of issues.

### D5. The original value as stored

Every file shows `originalValue` as the load stored it (task owner, option a):
the field involved, not the whole line. `Receivable.legacyRowText` cannot be
joined to an issue (no row number on the receivable, and no receivable for a
discarded or pending row).

## Risks / Trade-offs

- [Issue volume] → paging and the existing unique index on (file, row, reason);
  a new index only if a measurement asks.
- [No whole line for receivables] → accepted by the task owner; the screen says
  "valor original".
