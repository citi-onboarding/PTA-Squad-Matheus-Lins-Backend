---
change_id: f12-history-load-report
date: 2026-12-07
status: in-progress
owners: [thiagoac07]
tags: [f12, us-012, rn-16, history-load, admin]
related_adrs: [ADR-0010]
openspec_change: openspec/changes/f12-history-load-report/
---

# History load report for the administrator

## Objective

The history load of Sprint 2 (F11) records per spreadsheet a `SyncRun` with
its counts and a `HistoryLoadIssue` for every row it discarded, corrected, or
left pending, but nobody could read that record without the database. Task #32
(F12, US-012, Should) gives the administrator a read-only API with, per file,
what was read, loaded, corrected, discarded, and left pending, by kind of
problem, and the issues themselves. The screen is a separate pull request in
the web repository.

## Change made

- `history-load.reasons.ts`: one table with the Portuguese label of each of the
  24 reason codes, typed by `IssueReason`, so a code without a label does not
  compile; an unknown stored code is shown as itself.
- `history-load.report.ts`: the three files in report order (customers,
  orders, receivables) with their spreadsheet names and run entities, and the
  order of the problems (pending, discarded, corrected; the most frequent
  first).
- `history-load.report.repository.ts`: the latest `HISTORY_LOAD` run per file,
  the distinct rows with a `CORRECTED` issue per file, the problem counts, and
  the issue list ordered and paged in the database with bound parameters.
- `history-load.report.service.ts`, `history-load.schemas.ts`,
  `history-load.routes.ts`: `GET /history-load/report` and
  `GET /history-load/issues`, behind `requireRole("ADMIN")`, with Zod on the
  query and on every response; mounted in `create-app.ts`.

## Resulting behavior

- The report lists each file with a load: its latest run's id, start, end, and
  result, and read, loaded, discarded, and pending as the load stored them (read
  = loaded + discarded + pending), plus corrected rows and the problems by
  treatment and reason with their Portuguese label.
- Without any load, the report is `{ "files": [] }`.
- The issues list returns pending, then discarded, then corrected issues, by
  file and spreadsheet row, 50 per page, filtered by file, treatment, and
  reason, each with its row, reason label, and stored original and corrected
  values.
- Within a treatment, the most frequent problem comes first; a stored reason
  code without a label is shown as its code.
- A file, treatment, or reason outside the lists, or page 0, answers 400 in the
  problem format with the invalid field in `errors`; no session answers 401; any role but the administrator answers 403 ("Você não
  tem acesso a esta página").

## Impact

- **API:** two new read-only routes; `openapi.json` regenerated (`pnpm
openapi:check` clean inside `pnpm verify`). `HistoryLoadProblem` documents the
  `errors` list the 400 answer already carried.
- **Database:** none. No migration; the existing unique index on (file, row,
  reason) serves the queries of the current volume.
- **Security and privacy:** administrator only (RN-16); issue values are
  returned, never logged.
- **Original value:** every file shows the issue's stored `originalValue`, the
  field involved, labelled "valor original" on the screen (task owner's
  decision). The whole `titulos.csv` line cannot be shown: an issue cannot be
  joined to `Receivable.legacyRowText`, and discarded or pending rows have no
  receivable.
- **Labels:** the 24 Portuguese labels were written from the code names; the
  PM is asked to review them in the pull request.
- No AI or ERP call; no new dependency.

## Validations executed

All on 2026-12-07, Windows, Node 26, with `ANTHROPIC_API_KEY` and
`ERP_API_KEY` empty.

| Phase    | Command                                                                                                      | Result                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Red      | `pnpm exec vitest run src/modules/history-load/history-load.report.test.ts`                                  | `Tests 29 failed \| 1 passed (30)`, `Error: Not implemented` (the one passing finds the 24 codes)  |
| Red      | `pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts` | `Tests 14 failed (14)`, every route answering 404; the sample load ran                             |
| Green    | the two commands above                                                                                       | `Tests 30 passed (30)`; `Tests 14 passed (14)`                                                     |
| Green    | `pnpm verify`                                                                                                | exit 0: `Tests 999 passed (999)`, `Totals: 23 passed, 0 failed (23 items)`                         |
| Refactor | `pnpm verify`; the integration file                                                                          | exit 0, `Tests 999 passed (999)`; `Tests 14 passed (14)`; `openapi.json` unchanged by the refactor |
| Gates    | `pnpm format:check`                                                                                          | `All matched files use Prettier code style!`                                                       |
| Gates    | `pnpm verify`                                                                                                | exit 0: `Tests 999 passed (999)`, architecture `Tests 3 passed (3)`, `Totals: 23 passed, 0 failed` |
| Gates    | `pnpm build`                                                                                                 | exit 0                                                                                             |
| Gates    | `pnpm test:coverage`                                                                                         | thresholds met; statements 96.8 %, lines 96.87 % (the repository measures `src/shared` only)       |
| Gates    | `pnpm test:integration`                                                                                      | `Test Files 19 passed \| 1 skipped (20)`, `Tests 264 passed \| 11 skipped (275)`                   |
| Spec     | `pnpm exec openspec validate f12-history-load-report --strict`                                               | `Change 'f12-history-load-report' is valid`                                                        |

### Review fixes (`citi-review-change`, 2026-12-07)

The review after the pull request was opened found the 400 `errors` list
missing from `openapi.json`, two behaviors with tests but no scenario (the most
frequent problem first, an unknown code shown as itself), and three scenarios
only partly asserted. The spec gained the two scenarios and the `errors`
clause; the tests now assert "Problems by kind" with counts 2 and 1 (a third
copy of a cancelled order line in the fictional orders file), the 403 body, and
the filtered row order.

| Phase    | Command                                                                                                      | Result                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec     | `pnpm exec openspec validate f12-history-load-report --strict`                                               | `Change 'f12-history-load-report' is valid`                                                                                                                                |
| Red      | `pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts` | `Tests 1 failed \| 14 passed (15)`: `expected { type: { type: 'string' }, …(5) } to have property "errors"`                                                                |
| Green    | `pnpm openapi:generate`; the same file                                                                       | `Tests 15 passed (15)`                                                                                                                                                     |
| Refactor | the same file (imports of `create-app.ts` in order)                                                          | `Tests 15 passed (15)`                                                                                                                                                     |
| Gates    | `pnpm verify`                                                                                                | first run: `openapi.json is stale` (the refactor moved the path order); after `pnpm openapi:generate`, exit 0: `Tests 999 passed (999)`, architecture `Tests 3 passed (3)` |
| Gates    | `pnpm format:check`                                                                                          | `All matched files use Prettier code style!`                                                                                                                               |
| Gates    | `pnpm build`                                                                                                 | exit 0                                                                                                                                                                     |
| Gates    | `pnpm test:integration`                                                                                      | exit 0: `Test Files 20 passed (20)`, `Tests 276 passed (276)`                                                                                                              |

Compared with the first `openapi.json` of the pull request, the only content
change is `HistoryLoadProblem.properties.errors`; the rest is the position of
the history-load paths. `pnpm test:coverage` was not rerun: nothing under
`src/shared` changed.

The integration test runs the real F11 load twice on small fictional files of
the three spreadsheets before calling the routes. Not tested: the volume of the
real load (no measurement asked for an index).

## Related artifacts

- Task: `docs/tasks/history-load-report.md`
- Proposal: `openspec/changes/f12-history-load-report/proposal.md`
- Specification: `openspec/changes/f12-history-load-report/specs/legacy-history/spec.md`
- Design: `openspec/changes/f12-history-load-report/design.md`
- Tasks: `openspec/changes/f12-history-load-report/tasks.md`
- ADR: Not applicable. Two read-only routes inside the history-load module,
  guarded by the existing role middleware; no boundary, data contract of
  another module, dependency, provider, or security invariant changes (RN-16
  was already the rule). Related: ADR 0010 (history load module).

## Usage

The administrator's screen `/admin/carga` (web pull request) calls
`GET /history-load/report` for the file blocks and
`GET /history-load/issues?file=&treatment=&reason=&page=` for the list. The load
itself still runs with `pnpm load:history`.

## Implementation notes

- The issue list is ordered with a `CASE` on the treatment in SQL, because
  Prisma cannot order by a custom enum order; paging happens in the database.
- Issues are not tied to a run: the load replaces a file's issues on each run,
  so they always describe the latest one.
