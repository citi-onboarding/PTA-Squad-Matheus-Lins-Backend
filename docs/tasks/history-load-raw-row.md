---
title: History load keeps the whole row of each issue, and the safe-match rules are documented
date: 2026-12-09
owners: [thiagoac07]
tags: [f12, us-012, rn-09, rn-16, history-load, sprint-3]
related_specs:
  [openspec/changes/f12-history-load-report/specs/legacy-history/spec.md]
related_adrs: [ADR-0010]
---

# History load keeps the whole row of each issue, and the safe-match rules are documented

Task #33 of the Sprint 3 release guide (F12, US-012, Should), due 2026-12-11.
Paired with the web task that shows "Linha original".

## Objective

US-012 says: "given an issue, when the administrator opens it, they see the
original row and the reason". The #32 screen shows only the field value (for
example "C9999"), because only loaded receivables keep their line
(`Receivable.legacyRowText`). This task makes the load keep the raw row of every
pending and discarded row, in the three spreadsheets, and gathers the safe-match
rules of the load in one place for the acceptance review.

## Scope

### Included

- A new optional `HistoryLoadIssue.rawRow` text column, in a new migration.
- The load stores `rawRow` for every PENDING and DISCARDED issue: `titulos.csv`
  with the line as it is in the file; Clientes and Pedidos (.xlsx) with the row's
  cells joined by ";" in column order.
- `GET /history-load/issues` returns `rawRow`.
- Running `pnpm load:history` again fills `rawRow` without new issues (RN-16).
  Locally in this task; in the published environment at the merge to `main`,
  with `db:migrate:deploy`, by the task owner or the manager.
- A "Safe match" section in `docs/changes/f11-history-load.md` with the current
  rules and what does not count as a safe match, and a short Portuguese version
  for the acceptance review in `docs/data/safe-match-rules.pt-BR.md`.

### Out of scope / Non-goals

- Changing the cleaning or matching rules: they are only documented.
- Resolving an issue from the screen.
- `rawRow` for CORRECTED issues (loaded receivables already keep
  `legacyRowText`).

## Rules and contract

| Item       | Definition                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `issues.items[].rawRow`: string or null. Set for PENDING and DISCARDED issues of runs after this change; null for CORRECTED issues and for issues stored before it. The other #32 fields are unchanged. |
| Uniqueness | Unchanged: one issue per file, row number and reason. A second load updates `rawRow` of the existing issue.                                                                                             |
| Listing    | Unchanged (#32 filters, order and pages).                                                                                                                                                               |
| Update     | A new load run fills or updates `rawRow`; nothing else changes for an unchanged row.                                                                                                                    |
| Deletion   | Not applicable.                                                                                                                                                                                         |
| Errors     | Unchanged: 401 without a session, 403 for every role but ADMIN. `rawRow` is never logged.                                                                                                               |

## Acceptance criteria

- [ ] Given the line "894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em
      aberto" in `titulos.csv`, when the load runs, then its pending issue
      `customer_not_in_erp` has that whole line as `rawRow`.
- [ ] Given a pending or discarded row of Clientes or Pedidos, when the load
      runs, then its issue has the row's cells joined by ";" as `rawRow`.
- [ ] Given a corrected row, when the load runs, then its issue has no
      `rawRow`.
- [ ] Given an issue stored before this change, when the administrator lists
      the issues, then `rawRow` is null.
- [ ] Given the load run twice with the same files, when the report is read,
      then the counts are equal and no issue is duplicated.
- [ ] Given a manager or a seller, when they call `GET /history-load/issues`,
      then 403.
- [ ] Given `docs/changes/f11-history-load.md`, then it has a "Safe match"
      section with every rule and what is not safe, and the Portuguese version
      exists.

## Technical constraints

- New migration only; applied migrations untouched.
- Only the `history-load` module and the generated client; no other module.
- Integration test with the small sample load of #32 covering the three files.
- No AI or ERP call beyond what the load already does.

## Context and references

- PRD: US-012, US-011, RN-09, RN-16.
- PM decision of 2026-12-08: #32 was approved as is; this task closes the gap
  to the PRD.
- `docs/changes/f11-history-load.md`, `docs/changes/f11-legacy-orders.md`,
  ADR 0010.

## Pending decisions

None. Decided by the task owner on 2026-12-09, when approving the plan:

- The Portuguese version lives in `docs/data/safe-match-rules.pt-BR.md` (the
  #29 panel does not exist yet).
- The load in the published environment runs at the merge to `main`, with
  `db:migrate:deploy`, by the task owner or the manager.
- `rawRow` is filled in one place per spreadsheet plan, from the row number of
  each PENDING or DISCARDED issue.
