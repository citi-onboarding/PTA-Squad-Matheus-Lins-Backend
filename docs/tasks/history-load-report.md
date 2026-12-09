---
title: "History load report for the administrator (F12, #32)"
date: 2026-12-07
owners: [thiagoac07]
tags: [f12, us-012, rn-16, history-load, admin]
related_specs:
  [openspec/changes/f11-history-load/, openspec/changes/f11-legacy-orders/]
related_adrs: [ADR-0010]
---

# History load report for the administrator (F12, #32)

## Objective

The history load of Sprint 2 (F11) records, per spreadsheet, a `SyncRun` with
its counts and a `HistoryLoadIssue` for every row it discarded, corrected, or
left pending. Nobody can read that record without querying the database. The
administrator must see, per file, what was read, loaded, corrected, discarded,
and left pending, by kind of problem, and open each issue with its row and
reason (US-012). This task adds the read-only API; the portal screen is a
separate pull request in the web repository.

## Scope

### Included

- `GET /history-load/report`: for each file (`Clientes - Comercial.xlsx`,
  `Pedidos 2025-2026 - Comercial.xlsx`, `titulos.csv`), the latest
  `HISTORY_LOAD` run with start, end, result, and the counts read, loaded,
  corrected, discarded, and pending, and the issues grouped by treatment and
  reason.
- `GET /history-load/issues?file=&treatment=&reason=&page=`: the issues with
  spreadsheet row, treatment, reason in Portuguese, original and corrected
  value, 50 per page.
- One table translating every reason code into Portuguese, with a test that
  fails when a code has no translation.

### Out of scope / Non-goals

- Running the load from the portal (`pnpm load:history` stays).
- Fixing or resolving an issue from the portal.
- Changing the load, its cleaning rules, or the history tables (F11).
- Exporting the report.
- The screen `/admin/carga` and the menu item (web pull request).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | report: `files` [{`file`, `fileName`, `runId`, `startedAt`, `finishedAt`, `result`, `read`, `loaded`, `corrected`, `discarded`, `pending`, `byProblem` [{`treatment`, `reason`, `reasonLabel`, `count`}]}]. issues: `items` [{`id`, `file`, `rowNumber`, `treatment`, `reason`, `reasonLabel`, `originalValue`, `correctedValue`}], `page`, `pageSize`, `total`. `corrected` = rows with at least one `CORRECTED` issue. |
| Uniqueness | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Listing    | Pending first, then discarded, then corrected; within a group by spreadsheet row. Filters by file, treatment, and reason; 50 per page.                                                                                                                                                                                                                                                                                   |
| Update     | Not applicable: read-only.                                                                                                                                                                                                                                                                                                                                                                                               |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Errors     | 401 without a session; 403 for anyone but the administrator; 400 for a filter outside the lists (file, treatment, reason) or an invalid page.                                                                                                                                                                                                                                                                            |

Counts: for each file `read = loaded + discarded + pending`, as the load wrote
them; the report shows the stored numbers without recomputing. Without any
load, the report says the load has not run. Row contents are visible to the
administrator only and never logged (RN-16).

## Acceptance criteria

- [ ] Given a load that ran, when the administrator reads the report, then the three files show read, loaded, corrected, discarded, and pending, and read = loaded + discarded + pending in each.
- [ ] Given a file, when the administrator reads its problems by kind, then each reason has its Portuguese label, its count, and its treatment.
- [ ] Given an issue, when the administrator lists the issues, then it shows the spreadsheet row, the reason, and the original value.
- [ ] Given a filter by file, treatment, or reason, then the list holds only matching issues, 50 per page, pending first.
- [ ] Given no load ever ran, when the administrator reads the report, then it says so, with no file data.
- [ ] Given a manager, a seller, or finance, when they call either route, then the answer is 403; without a session, 401.
- [ ] Given a filter outside the lists, then the answer is 400.
- [ ] Given a reason code the load can write, then it has a Portuguese label (test fails otherwise).

## Technical constraints

- Read-only: no migration, except an index on `HistoryLoadIssue` if a
  measurement asks for it.
- Routes in the history-load module, importing no other module; administrator
  permission with `requireRole("ADMIN")`, as #28.
- Integration test with a small sample load of the three spreadsheets
  (`tests/support/legacy-files.ts`).
- No call to the AI or the ERP.

## Context and references

- PRD: US-012 (Should), RN-16; prototype: the administrator's "Carga do
  histórico" screen.
- Sprint 2 base: `docs/changes/f11-history-load.md`,
  `docs/changes/f11-legacy-orders.md`; ADR 0010.
- `SyncRun.entity`: `legacy-customers`, `legacy-orders`, `legacy-receivables`.
- Reason codes: `IssueReason` in `src/modules/history-load/history-load.types.ts`
  (24 codes).

## Pending decisions

None. Decided by the task owner on 2026-12-07: every file, receivables
included, shows the issue's stored `originalValue`, labelled "valor original"
(option a). No whole line is shown for `titulos.csv`, because an issue cannot be
joined to `Receivable.legacyRowText` and discarded or pending rows have no
receivable. The load stays unchanged.
