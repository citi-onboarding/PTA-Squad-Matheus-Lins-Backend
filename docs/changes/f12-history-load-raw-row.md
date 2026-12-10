---
change_id: f12-history-load-raw-row
date: 2026-12-09
status: in-progress
owners: [thiagoac07]
tags: [f12, us-012, rn-09, rn-16, history-load, sprint-3]
related_adrs: [ADR-0010]
openspec_change: openspec/changes/f12-history-load-raw-row/
---

# History load keeps the whole row of each issue; safe-match rules documented

## Objective

US-012 asks that an administrator opening an issue sees the original row and
the reason. The #32 report kept only the field value. Task #33 (F12) makes the
load keep the raw row of every pending and discarded row, and gathers the
safe-match rules for the acceptance review.

## Change made

- Migration `20261209140000_history_load_issue_raw_row`: nullable
  `HistoryLoadIssue.rawRow` (additive).
- `withRawRows` (`history-load.types.ts`) adds the raw row of each PENDING or
  DISCARDED issue by row number. The service applies it once per file before
  saving: the Clientes cells joined by ";", and the `rawLine` the Pedidos and
  `titulos.csv` readers already built. The plans, their rules and their unit
  tests did not change.
- The repository stores `rawRow` and updates it when it changes, so a second
  run fills it on the existing issues.
- `GET /history-load/issues` returns `rawRow`; `openapi.json` regenerated.
- A "Safe match" section in `docs/changes/f11-history-load.md`, checked against
  the code, and a short Portuguese version in
  `docs/data/safe-match-rules.pt-BR.md`.

## Resulting behavior

- A pending or discarded `titulos.csv` row keeps its line as written, for
  example `894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em aberto`
  for `customer_not_in_erp`.
- A pending or discarded Clientes or Pedidos row keeps its cells joined by ";"
  in column order.
- CORRECTED issues keep no `rawRow`; issues stored before this change return
  `rawRow: null`.
- A second load with the same files gives the same counts and no duplicated
  issue (RN-16).
- Only the administrator reads `rawRow`; the load logs only counts.

## Impact

- **API:** one new nullable field in `GET /history-load/issues`; other fields
  unchanged.
- **Database:** one nullable column; existing rows stay null until the next
  load.
- **Operations:** after the deploy to the published environment, run
  `pnpm db:migrate:deploy` and `pnpm load:history` (at the merge to `main`, by
  the task owner or the manager), then check `/health/live`.
- **Rollback:** revert the code; the nullable column can stay (nothing reads
  it then). The applied migration is never edited or deleted; removing the
  column would take a new corrective migration.
- **Web:** the paired change shows "Linha original"; deploy this backend first,
  because the web schema expects `rawRow`.
- **Documentation finding:** two current rules differ from the task text and
  were documented as the code applies them, without changing them:
  - in `titulos.csv` a customer code outside the formats is pending as
    `unreadable_value`, not `customer_not_in_erp`;
  - in the customer register a 3-digit code is not zero-padded (pending
    `customer_not_in_erp`); padding happens only in `titulos.csv`, when the
    row's order confirms the customer.

  The PM accepted both as they are on 2026-12-10. Neither touches a row of
  the real files: the real `titulos.csv` has no customer code outside the
  formats, and the real customer register has no 3-digit code.

## Validations executed

All on 2026-12-09, Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`, Docker Desktop running.

| Gate                                                            | Result                                                                           |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm format:check`                                             | `All matched files use Prettier code style!`                                     |
| `pnpm verify`                                                   | exit 0; OpenSpec `Totals: 29 passed, 0 failed`; OpenAPI and skills checks pass   |
| `pnpm build`                                                    | exit 0                                                                           |
| `pnpm test:coverage`                                            | `Tests 1205 passed (1205)`; all files 96.92% lines, 93.33% branches              |
| `pnpm test:integration`                                         | `Test Files 24 passed \| 1 skipped (25)`; `Tests 384 passed \| 11 skipped (395)` |
| `pnpm exec openspec validate f12-history-load-raw-row --strict` | `Change 'f12-history-load-raw-row' is valid`                                     |

TDD evidence:
[red](../../openspec/changes/f12-history-load-raw-row/red-evidence.md),
[green](../../openspec/changes/f12-history-load-raw-row/green-evidence.md),
[refactor](../../openspec/changes/f12-history-load-raw-row/refactor-evidence.md).

Local load with the real spreadsheets, on a disposable copy of the development
database (the files were not copied anywhere): two runs gave the same counts
(customers read 139, loaded 125, discarded 13, pending 1; receivables 8313,
7955, 340, 18; orders 15359, 15325, 30, 4). All 406 pending and discarded
issues have `rawRow`, none of the 863 corrected ones does, and no issue is
duplicated. The task's example line is not in the real `titulos.csv`; it is in
the #32 sample the integration test loads.

## Related artifacts

- Task: [docs/tasks/history-load-raw-row.md](../tasks/history-load-raw-row.md)
- Proposal: [proposal.md](../../openspec/changes/f12-history-load-raw-row/proposal.md)
- Specification: [legacy-history](../../openspec/changes/f12-history-load-raw-row/specs/legacy-history/spec.md)
- Design: Not applicable; one column and one helper in the existing module.
- Tasks: [tasks.md](../../openspec/changes/f12-history-load-raw-row/tasks.md)
- Safe match: [f11-history-load.md#safe-match](f11-history-load.md#safe-match),
  [safe-match-rules.pt-BR.md](../data/safe-match-rules.pt-BR.md)
- ADR: Not applicable. One nullable column and one helper inside the
  `history-load` module of ADR 0010, with no new dependency, boundary or
  security invariant (`rawRow` follows the existing `originalValue` rule:
  administrator only, never logged). No trigger in `docs/adr/README.md` is
  reached.

## Usage

Run `pnpm load:history` after deploying the migration; the issues of
`GET /history-load/issues` then carry `rawRow`.

## Implementation notes

- The plans' unit tests compare issues exactly (31 comparisons in the orders
  plan alone), so `rawRow` is attached in the service rather than in each plan.
- `history-load.orders.repository.integration.test.ts` compares stored rows
  exactly and gained `rawRow: null`.
