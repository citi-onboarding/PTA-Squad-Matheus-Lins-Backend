## Context

See proposal.md (Why) and `specs/legacy-history/spec.md` for the required behavior. Current state that shapes the approach:

- The first-read report (`docs/data/legacy-spreadsheets-profile.md`) and its Python package in `ml/legacy_profile/` measured every format and problem; they are the reference for the rules, but the Python tests do not run in CI, so the load is written in TypeScript (ADR 0001, report recommendation).
- `Receivable.number` is the unique key for both sources (ADR 0002). The ERP sync and the F06 refresh always overwrite a receivable without `erpUpdatedAt`, which is what spreadsheet receivables have (ADR 0009), so a later ERP record replaces a legacy one with the same number.
- `SyncRun` already has the HISTORY_LOAD type, `itemsRead`, `itemsRejected`, `result`, and `error`. The ERP sync writes `ERP_SYNC` runs per entity (`customers`, `products`, `receivables`).
- The credit rule (ADR 0008, F06 spec "Legacy receivables still count") sums every OPEN and OVERDUE receivable regardless of source.
- Inspected file shapes (2026-12-02): `titulos.csv` is UTF-8, semicolon-separated, with the header on row 1 (`id_titulo;id_cliente;num_pedido;parcela;valor;data_emissao;data_vencimento;data_pagamento;status`). Its customer codes are `C` plus 4 digits, `C` plus 3 digits (40), lowercase `c` plus 4 digits (39), or empty (36). The customer register has its header on row 3 and the orders sheet on row 4.
- The spreadsheets contain CNPJs, contact names, and phones; they stay in the git-ignored `ml/data/raw/`.

## Goals / Non-Goals

**Goals:**

- Keep every rule a pure function over text rows, testable without files or a database.
- Make the load all-or-nothing per file and safe to re-run.
- Keep the module isolated: it reads ERP data from the database, never from the ERP and never through another module.

**Non-Goals:**

- Streaming or memory optimizations: the largest file has about 15,000 rows.
- A generic spreadsheet import framework; the readers know these three files.
- Re-implementing the profile's statistics (suspicious quantities, seller nicknames), which belong to the orders load.

## Decisions

### D1. Module layout

`src/modules/history-load/`:

- `history-load.readers.ts`: opens the files and returns rows of text cells with their spreadsheet row numbers, after checking the expected header names. Uses `exceljs` for `.xlsx` and `csv-parse` for the CSV (`delimiter: ";"`, `bom: true`, every value as a string). The rows it returns are parsed with Zod schemas (every cell a string, row numbers positive integers), as the repository validates every external input; a row that fails is a `HistoryFileError`. A missing file or unexpected header throws a typed `HistoryFileError` naming the file; the header message names the missing expected columns and only counts the unexpected ones, because without a header those would be the first data row.
- `history-load.parsers.ts`: pure converters for dates, money, installments, statuses, and customer codes, each returning a value or `undefined` (unreadable).
- `history-load.customers.ts`: pure planner from register rows and ERP customers to mappings and load issues.
- `history-load.receivables.ts`: pure planner from receivable rows, the legacy order → customers index, the ERP customer codes, and the ERP receivable numbers to receivable writes and load issues.
- `history-load.orders-index.ts`: pure builder of the legacy order → customer codes index from the orders sheet.
- `history-load.repository.ts`: Prisma reads (ERP customers, ERP receivable numbers, last successful ERP sync per entity) and writes (one transaction per file).
- `history-load.service.ts`: orchestrates preflight, planning, writing, and the `SyncRun`s; receives the readers, repository, clock, and logger by injection.
- `history-load.output.ts`: `formatOutcome`, the only text the command prints (per-file counts, the failing file, or the missing or running ERP sync), so it is unit-tested.
- `scripts/load-history.ts` and `pnpm load:history`, like `pnpm sync:erp`; it prints `formatOutcome`, and any unexpected error only as `history load failed` with exit code 1, because a database error can render the values it tried to write.

Rejected: putting the parsers in `src/shared`; nothing else uses them yet, and the orders load will live in the same module.

### D2. Preflight, then plan, then write

1. Read and validate all three files. Any `HistoryFileError` records a FAILURE run for the failing file (entity `legacy-customers` or `legacy-receivables`; the orders file is reported under `legacy-receivables`, the load that needs it) and stops before any write.
2. Check that the last `ERP_SYNC` run for `customers` and for `receivables` has a SUCCESS, and that no `ERP_SYNC` run is RUNNING (the lock of ADR 0006). If not, stop with `erp-sync-required` or `erp-sync-running` and write nothing.
3. Plan the customer register, then write it in one transaction with its `SyncRun`.
4. Plan the receivables, then write them in one transaction with their `SyncRun`. Inside that transaction, the repository reads the stored receivables of the planned numbers; if one is now stored with `source = ERP` (a sync started after step 2), it throws `ErpChangedError`, the transaction writes nothing, and the service records a FAILURE run "ERP data changed during the load; run it again". The ERP data still wins (ADR 0009), and the counts never claim a row that was skipped.

Planning everything in memory first keeps the rules pure and makes the write a mechanical step. One transaction per file means a failure halfway leaves that file as it was. The transactions use a raised timeout, because thousands of rows exceed Prisma's 5-second default.

Rejected: one transaction for both files (a receivables failure would also undo a correct customer mapping, and the counts are per file anyway); row-by-row commits (a failure would leave a half-loaded file).

### D3. New tables and columns (one additive migration)

| Object                        | Fields                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HistoryLoadIssue` (new)      | `id`; `file` (`CUSTOMERS`, `RECEIVABLES`); `rowNumber` Int; `treatment` (`DISCARDED`, `CORRECTED`, `PENDING`); `reason` String; `originalValue` String?; `correctedValue` String?; `updatedAt`. Unique (`file`, `rowNumber`, `reason`). |
| `LegacyCustomerMapping` (new) | `id`; `rowNumber` Int unique (register row); `legacyCode` String?; `legacyName` String?; `customerCode` → `Customer.code`, `onDelete: Restrict`; `method` (`EXACT_CODE`, `COMPANY_NAME`); `updatedAt`.                                  |
| `Receivable`                  | `legacyOrderNumber` Int?; `legacyRowText` String? (original CSV line).                                                                                                                                                                  |
| `SyncRun`                     | `itemsLoaded` Int?, `itemsDiscarded` Int?, `itemsPending` Int?, null for ERP sync runs.                                                                                                                                                 |

- The issue's `originalValue` holds only the fields involved in the problem (codes, company name, status, amount), never the whole register row, which has CNPJs, contacts, and phones.
- `reason` is a stable code; the spec's phrases map to it: blank row `blank_row`, total row `total_row`, not in ERP `not_in_erp`, no single ERP customer `no_single_erp_customer`, corrected: ERP wins `erp_value_wins`, exact duplicate `exact_duplicate`, conflicting duplicate `conflicting_duplicate`, ERP wins `erp_wins`, October receivable not in ERP `october_not_in_erp`, reversed receivable `reversed_receivable`, code does not match the order's customer `code_order_mismatch`, no single customer for the order `no_single_order_customer`, customer code rewritten `customer_code_rewritten`, customer taken from the order `customer_from_order`, plus `unreadable_value` for a cell no rule can read and `customer_not_in_erp` for a code the ERP does not have.
- `method` has no zero-padded value: register codes follow the standard; zero-padding only happens in receivables and is recorded as a `customer_code_rewritten` issue.
- In the customer register, only the row whose code is `TOTAL` is a total row; a non-blank row with neither code nor company name is pending `no_single_erp_customer`. An `erp_value_wins` issue's original value names the code and its rows, for example `C0112 (rows 71, 90)`.

Rejected: counts derived from issues (the US-012 screen would sum on every read); a separate summary table (duplicates `SyncRun`); a `REVERSED` status (manager, 2026-12-02); one issue per converted cell (thousands of noise lines; the original row text already keeps the source).

### D4. Idempotency

- Receivables: the plan is compared with the stored spreadsheet receivables by number; new numbers are inserted in batches, changed ones updated, unchanged ones left alone. Numbers stored with `source = ERP` are never in the write set.
- Mappings: upsert by register row number.
- Issues: each run replaces the file's issues with the new plan (upsert by `file`, `rowNumber`, `reason`, then delete that file's issues not in the plan), so the report always matches the last run.
- A legacy receivable that is no longer produced (for example, a file corrected by the client) is not deleted; it is left as it was and the change is visible in the counts. Deleting loaded history is out of scope.

Rejected: delete-and-reload of spreadsheet receivables (simple, but a moment of missing history for the credit rule and new ids on every run).

### D5. Receivable rules, in order

For each CSV row, the first matching rule decides:

1. Duplicate of an earlier row → discarded `exact_duplicate`. Rows are compared by their converted values (number, installment, amount, dates, status, order number) and the customer cell trimmed and uppercased, so `01/03` and `1/3`, or `2358,78` and `R$ 2.358,78`, are the same value; a row whose values cannot be read, and an `Estornado` row, are compared by their text.
2. Status `estornado` → discarded `reversed_receivable`.
3. Unreadable number, date, amount, installment, or status; a number, order number, or amount in cents outside the `Int` column range (±2,147,483,647); or a negative amount (only `Estornado` rows may be negative, and rule 2 already took them) → pending `unreadable_value`.
4. Number stored with `source = ERP` → discarded `erp_wins`, before any conflict check: the ERP wins whatever the spreadsheet says (RN-09).
5. Number repeated with other values, including another installment → every row of the group pending `conflicting_duplicate`. The group key is the receivable number alone, because `Receivable.number` is unique (ADR 0002): two rows with one number can never both be stored. `Estornado` rows are left out of the groups, so a reversal never sends the receivable it reverses to pending.
6. Issued on or after 2026-10-01 (Recife) → pending `october_not_in_erp`.
7. Customer code: trimmed and uppercased; `C` plus 3 digits → zero-padded and checked against the order index, or pending `code_order_mismatch`; empty → the order's single customer, or pending `no_single_order_customer`; anything else unreadable → pending `unreadable_value`; not an ERP customer → pending `customer_not_in_erp`. A rewritten or filled code adds a `CORRECTED` issue.
8. Otherwise loaded, with `legacyOrderNumber` from `num_pedido` and `legacyRowText` from the line.

Lowercase `c` plus 4 digits is a format conversion (no issue), like a date format. Dates are read day-first, as the report found in every slashed date, and stored as Recife midnight with the ERP mapper's convention (ADR 0008).

### D6. Legacy order index

From the orders sheet, `Nº Pedido` → the set of customer codes of its lines. A `Cliente` cell with a code is normalized like D5; a company name is resolved only when it equals exactly one ERP customer's company name; otherwise the line adds nothing. An order "has a single customer" when its set has exactly one code.

### D7. Dependencies

`exceljs` and `csv-parse`, pinned to exact versions, as production dependencies (the command runs from the built image like `sync:erp`). Rejected: `xlsx` from npm (frozen at 0.18.5 with known advisories; newer builds are only on the vendor's CDN); a hand-written CSV parser (quoting and BOM edge cases for little gain). Recorded in ADR 0010.

## Risks / Trade-offs

- [Unpaid legacy receivables reduce available credit under the F06 rule: 624 receivables issued before October, about R$ 2.9 million, 118 of 120 customers on 2026-12-02] → decided by the manager on 2026-12-02: credit and current-state screens will read only ERP receivables (RN-01, RN-09), in the separate task "Credit and current customer state from ERP receivables only" (F04, F06). This change does not change; the load runs on a shared database only after that task is merged.
- [An ERP sync later brings a receivable with a legacy number] → ADR 0009 already makes the ERP overwrite it; the next load run counts that row as `erp_wins`.
- [An ERP sync runs while the load writes] → the load refuses to start during a running sync, and a sync that starts afterwards makes the receivables transaction fail with `ErpChangedError` instead of miscounting (review fix, 2026-12-02). The load does not take the sync lock itself, so the scheduler is not blocked by a load.
- [Error messages that carry data] → header errors count unexpected columns instead of naming them, and the command prints only `history load failed` for unexpected errors.
- [exceljs returns typed cells (numbers, dates) instead of typed text] → the reader converts each cell to its text the same way for every file; tests cover numeric order numbers and codes.
- [Large transactions] → batched inserts and a raised transaction timeout; measured on the real files before the PR.
- [The orders sheet changes when the orders load is built] → this change only reads two columns of it; the orders load owns the rest.

## Migration Plan

- One additive migration: two tables, two enums for issue file and treatment, one enum for the mapping method, and nullable columns on `Receivable` and `SyncRun`. No data backfill; existing rows get nulls.
- Rollback: the load writes only its own tables, `SyncRun`s, and spreadsheet receivables; removing them is a corrective migration or a scoped delete of `source = SPREADSHEET` receivables, never an edit of the applied migration.
- Archive note: `legacy-history` is still only in `f11-legacy-profile`, so this change should be archived after it.
