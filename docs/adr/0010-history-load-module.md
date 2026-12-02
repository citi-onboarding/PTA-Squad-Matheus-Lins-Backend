---
title: ADR-0010
status: proposed
date: 2026-12-02
owners: [Flávio Norberto Marques de Santana]
tags: [F11, US-011, RN-09, RN-16, RN-17, history-load, legacy, dependencies]
supersedes: null
superseded_by: null
---

# 0010: The history load is a backend module that reads the spreadsheets with exceljs and records every row

## Context

DistriLux's history before October 2026 lives only in three hand-filled
spreadsheets (`Clientes - Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`,
and `titulos.csv`); the ERP holds no receivable issued before 2026-10-01. The
first read of the spreadsheets (F11 sprint 1,
`docs/data/legacy-spreadsheets-profile.md`) was a Python package under `ml/`,
and recommended that the sprint 2 load be decided in an ADR, because:

- the load writes tables owned by the Prisma schema and its migrations;
- the Python tests in `ml/` do not run in CI;
- reading `.xlsx` from Node.js needs a new dependency;
- every correction and discard must be recorded with its reason (RN-16), and
  the US-012 report screen will read that record.

The orders load and the churn model variables will reuse the same module and
tables, so the choice is hard to reverse once they exist.

## Decision

- **Module.** The history load is the TypeScript module
  `src/modules/history-load/`, run by `pnpm load:history [folder]`, with pure
  rules (parsers and planners) separated from the readers and the Prisma
  repository. It reads the original files from `ml/data/raw/` (git-ignored) and
  never edits them.
- **Readers.** `.xlsx` files are read with `exceljs` and the CSV with
  `csv-parse`, both pinned to exact versions (4.4.0 and 7.0.3). Every cell is
  turned into the text a person sees before any rule runs, so the rules work on
  text whatever type the workbook stored. The rows the readers return are
  parsed with Zod schemas, as every external input of the backend is; the
  parsers then decide what each text means.
- **Load record.** One additive migration adds:
  - `HistoryLoadIssue`: every discarded, corrected, or pending row, with file,
    spreadsheet row, treatment, a stable reason code, and only the values
    involved (never a whole register row, which has CNPJs, contacts, and
    phones); unique by file, row, and reason;
  - `LegacyCustomerMapping`: each register row and the ERP customer it matches
    (exact code or exactly one company name);
  - `Receivable.legacyRowText`: the original CSV line of each spreadsheet
    receivable, so format conversions keep the source without one issue per
    converted cell;
  - `Receivable.legacyOrderNumber`: the legacy order number, kept apart from
    `erpOrderNumber` because the two numberings collide;
  - `SyncRun.itemsLoaded`, `itemsDiscarded`, and `itemsPending`, filled only by
    history-load runs.
- **Rules future changes must preserve.**
  - Each file is planned in memory and written in one transaction; a missing
    file, unexpected columns, no previous successful ERP sync, or an ERP sync
    still RUNNING (the `SyncRun` lock of ADR 0006) writes nothing. The load
    does not take that lock itself, so it never blocks the scheduler.
  - Per file, rows read = loaded + discarded + pending, and a re-run with the
    same files leaves the same data (RN-16).
  - The load never overwrites a receivable stored from the ERP (RN-09); ADR 0009
    still lets the ERP overwrite spreadsheet receivables. If a sync stores a
    planned number while the receivables are written, the transaction fails
    with `ErpChangedError` and the run is a FAILURE, so the counts never claim
    a row the ERP owns.
  - Logs and command output carry only counts and file names, never row
    contents; header errors count unexpected columns instead of naming them,
    and unexpected errors print only `history load failed`.

## Consequences

### Positive

- One owner for the schema: the load is migrated, typechecked, and tested with
  the rest of the backend, and CI runs its unit and integration tests.
- Every legacy row is explained in the database, ready for the US-012 report
  screen, which reads the counts straight from `SyncRun`.
- The rules are pure functions over text, so the orders load can reuse the
  parsers and the customer matching.
- Measured on the real files on 2026-12-02: 8,313 receivable rows and 139
  register rows load in about 11 seconds, and a second run gives the same
  counts.

### Negative

- `exceljs` adds 125 packages, some of them deprecated (`fstream`,
  `rimraf@2`, `uuid@8`, `glob@7`), and its last release is 4.4.0. It is only
  used by the load command, but it ships in the production image because the
  module lives in `src`.
- `legacyRowText` duplicates the CSV line in the database (about 70 bytes per
  receivable).
- Unpaid legacy receivables are stored with their spreadsheet status and count
  in the available limit under the existing credit rule (ADR 0008, F06). On
  2026-12-02 that is 624 receivables of 118 customers; whether they should
  count is an open question for the manager, and the load must not run on a
  shared database before it is answered. The task owner recommends that
  credit and current-state screens read only ERP receivables (RN-01, RN-09),
  in a separate fix to F04/F06 merged before the load runs on a shared
  database, and that the churn variables never treat these receivables as
  overdue.
- The readers know these three files (header rows 3 and 4, exact CSV columns);
  a new layout needs a code change.

## Alternatives considered

### Load from Python, reusing `ml/legacy_profile/`

Faster to start, because the first read already parses every format. Rejected:
it writes the portal database outside the schema owner, and its tests do not run
in CI (report recommendation, ADR 0001).

### `xlsx` (SheetJS) from npm

The best-known reader. Rejected: the npm package is frozen at 0.18.5 with known
security advisories, and newer builds are published only on the vendor's CDN,
outside the registry and the lockfile's usual flow.

### A hand-written CSV parser

`titulos.csv` is simple (semicolon, no quotes seen). Rejected: BOM, quoting, and
line-ending edge cases are easy to get wrong for little saving; `csv-parse` is
small and has no dependencies.

### One issue per converted cell, or no record of conversions

One issue per cell would add thousands of report lines saying "date
reformatted"; recording nothing would lose the original text the first-read
report asks to keep. The original row text keeps the source once per row.

### Counts derived from the issue table, or a separate summary table

Deriving the split would make the US-012 screen sum issues on every read; a
summary table would duplicate `SyncRun`, which already records each run.

## References

- OpenSpec change: `openspec/changes/f11-history-load/` (proposal,
  `legacy-history` spec, design D1–D7)
- Change summary: `docs/changes/f11-history-load.md`
- Task: `docs/tasks/history-load.md`
- First-read report: `docs/data/legacy-spreadsheets-profile.md`
- PRD: US-011, US-012, RN-09, RN-16, RN-17; sections 7.4 and 7.7
- ADR 0001 (repository structure), ADR 0002 (receivable number key), ADR 0008
  (shared credit rule), ADR 0009 (newer ERP data wins)
