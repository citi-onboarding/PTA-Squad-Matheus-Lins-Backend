---
title: Load and clean customers and receivables from the legacy spreadsheets
date: 2026-12-02
owners: [Flávio Norberto Marques de Santana]
tags: [F11, US-011, RN-09, RN-16, RN-17, history-load, legacy]
related_specs:
  - openspec/changes/f11-legacy-profile/specs/legacy-history/spec.md
  - openspec/changes/base-data-model/specs/erp-data-synchronization/spec.md
  - openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md
related_adrs: [ADR-0001, ADR-0002, ADR-0008, ADR-0009]
---

# Load and clean customers and receivables from the legacy spreadsheets

## Objective

DistriLux's history before October 2026 lives only in legacy spreadsheets. This
task brings into the portal database the legacy customer register (only to
cross-check it with the ERP) and the receivables of `titulos.csv`, cleaned and
linked to ERP customer codes, with every row explained as loaded, discarded, or
pending (RN-16). The ERP wins every conflict (RN-09). F11 (US-011), sprint 2,
3 story points.

## Scope

### Included

- A new, additive migration with:
  - a load-issue table: file, spreadsheet row, treatment (discarded, corrected,
    or pending), reason, original value, and corrected value;
  - a customer mapping table: legacy code or company name → ERP customer code,
    with the matching method (exact code, zero-padded code, or exact company
    name) and the source row;
  - a nullable `legacyOrderNumber` on `Receivable`, the order number of the
    legacy spreadsheets, kept apart from `erpOrderNumber`;
  - nullable `itemsLoaded`, `itemsDiscarded`, and `itemsPending` counts on
    `SyncRun`, filled by history-load runs;
  - the original text of each loaded spreadsheet row, stored once per row.
- A TypeScript `history-load` module in the backend and a `pnpm load:history`
  command, reading the files from `ml/data/raw/` without changing them.
- `Clientes - Comercial.xlsx`: fills the customer mapping table only; it never
  creates or changes a `Customer`.
- `titulos.csv`: upserts `Receivable` rows with `source = SPREADSHEET`, with
  dates, amounts in cents, installments, and statuses in one format, and without
  duplicates.
- `Pedidos 2025-2026 - Comercial.xlsx`: read only to know each legacy order's
  customer, to check 3-digit customer codes and to fill missing customer codes
  of receivables. No order is written.
- One `SyncRun` with `type = HISTORY_LOAD` per loaded file, with its counts.

### Out of scope / Non-goals

- Loading orders and order items (task "Load and clean the orders from the
  spreadsheets"); seller nickname mapping belongs there.
- The load report screen and any HTTP route (US-012).
- Changing how credit, overdue lists, or dashboards read receivables (F04, F06).
  The question of legacy unpaid receivables in the credit limit is tracked
  separately (see Context and references).
- Editing, converting, or re-saving the original spreadsheets.
- Creating new customers from the legacy register (PRD 7.7).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | **Receivable from `titulos.csv`:** `id_titulo`→`number`; `id_cliente`→`customerCode`; `num_pedido`→`legacyOrderNumber`, only for receivables issued up to 2026-09-30; `parcela`→`installment` as `n/m` (`01/03` and `1 de 3` become `1/3`); `valor`→`amountCents` (`R$ 325,50`, `9.346,12`, and `9346.14` become integer cents); `data_emissao`→`issuedAt`, `data_vencimento`→`dueAt`, `data_pagamento`→`paidAt` (empty stays null), from ISO, `dd/mm/yyyy`, `dd/mm/yy` (20yy), `dd-mm-yyyy`, and spreadsheet serials (days since 1899-12-30), as Recife midnight like the ERP mapper; `status` trimmed, lowercased, and without accents: `pago`→`PAID`, `em aberto`→`OPEN`, `vencido`→`OVERDUE`; `source = SPREADSHEET`; `erpOrderNumber` and `erpUpdatedAt` null. **Customer code:** off-pattern codes become `C` plus 4 digits; a 3-digit code (`C004`) is zero-padded (`C0004`) and must match the customer of the legacy order named in the receivable. **Customer mapping:** one entry per customer-register row that matches an ERP customer by code, or, without a code, by exactly one ERP company name. **Load record:** a format conversion keeps the original row text once per loaded row and creates no load issue; a problem correction (customer code rewritten, customer taken from the legacy order, ERP value preferred) creates a "corrected" load issue with original and corrected values. **SyncRun counts:** `itemsRead`, `itemsLoaded`, `itemsDiscarded`, and `itemsPending`; `itemsRejected` = discarded + pending. |
| Uniqueness | A receivable is identified by `Receivable.number` (ADR 0002). A number already stored with `source = ERP` is never overwritten and counts as discarded, reason "ERP wins" (RN-09, ADR 0009). Duplicate rows (same values after format conversion) load once; the copies are discarded. Rows that share the number with different values, including another installment, all go to pending; an `Estornado` row is not compared, so it never sends the receivable it reverses to pending. A customer-register code that appears on several rows with different values maps every row to the same ERP customer; each row counts as loaded with a "corrected: ERP wins" load issue. A load issue is identified by file, row, and reason, so a re-run updates it instead of adding another.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Update     | Re-running with the same files gives the same database state and the same counts (RN-16). Receivables issued from 2026-10-01 are never loaded from the spreadsheet: when the number exists in the ERP data, the row is discarded as "ERP wins"; when it does not, the row goes to pending. Customer status always comes from the ERP, including legacy `ok` and `Prospect`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Deletion   | The load never deletes customers or ERP receivables. Discarded rows: blank and total rows of the customer register, `Prospect` rows without an ERP customer, exact duplicates, receivables with status `Estornado` (reason "reversed receivable"; not customer debt, RN-01, not invoicing, RN-17, not a purchase for churn), and "ERP wins" rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Errors     | A missing file or unexpected columns stops the load before any write and records a FAILURE `SyncRun` with the error. A load without a previous successful ERP sync of customers and receivables stops before any write. Pending reasons: customer without code and no single company-name match; customer code not in the ERP (except `Prospect`); receivable without customer whose legacy order has no single customer; 3-digit code that does not match the order's customer; number and installment repeated with different values; receivable issued from 2026-10-01 that is not in the ERP. Logs never contain row contents, company names, or CNPJs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Acceptance criteria

- [ ] Given both files, when the load runs, then receivables have dates, amounts, and statuses in a single format, and each legacy customer is linked to its ERP code when there is a safe match.
- [ ] Given repeated rows, when the load runs, then each receivable appears once.
- [ ] Given an October 2026 receivable that already came from the ERP, when the load runs, then it is not duplicated and the stored ERP receivable is unchanged.
- [ ] Given the load run twice, when checked, then the totals do not change.
- [ ] Given the end of the load, when checked, then, per file, rows read = loaded + discarded + pending.
- [ ] Given a receivable issued from 2026-10-01, when the load runs, then it is not linked to any legacy order.
- [ ] Given a code `C004` whose legacy order belongs to customer `C0004`, when the load runs, then the receivable is stored with `C0004`.
- [ ] Given a code `C004` whose legacy order belongs to another customer, when the load runs, then the row goes to pending with its reason.
- [ ] Given a receivable with status `Estornado`, when the load runs, then it is not stored and is discarded with reason "reversed receivable".
- [ ] Given a receivable number stored with `source = ERP`, when the load runs, then the stored receivable is unchanged and the row counts as discarded "ERP wins".
- [ ] Given a receivable issued up to 2026-09-30, when the load runs, then its legacy order number is stored in `legacyOrderNumber` and `erpOrderNumber` stays null.
- [ ] Given a receivable without customer whose legacy order has a single customer, when the load runs, then it is stored with that customer and the correction is recorded; when the order has no single customer, the row goes to pending.
- [ ] Given two receivable rows with the same number and different values, including another installment, when the load runs, then both go to pending and neither is stored.
- [ ] Given a receivable issued from 2026-10-01 whose number is not in the ERP data, when the load runs, then the row goes to pending.
- [ ] Given a legacy customer with status `ok` or `Prospect` and an ERP code, when the load runs, then the mapping points to the ERP code and the stored customer keeps its ERP status.
- [ ] Given a legacy `Prospect` without an ERP customer, when the load runs, then no mapping is created and the row is discarded with its reason.
- [ ] Given a legacy customer without code whose company name matches exactly one ERP customer, when the load runs, then the mapping uses that ERP code; with no single match, the row goes to pending.
- [ ] Given the legacy customer register, when the load runs, then no customer is created or changed.
- [ ] Given a customer-register code on two rows with different values, when the load runs, then both rows map to the same ERP customer, count as loaded, and record "corrected: ERP wins".
- [ ] Given a loaded receivable whose date was written as `04/01/25`, when the load runs, then the receivable keeps the original row text and no load issue is created for the format.
- [ ] Given a finished load, when its `SyncRun` is read, then it shows rows read, loaded, discarded, and pending for that file.
- [ ] Given a missing file or a file with unexpected columns, when the load runs, then nothing is written and a FAILURE `SyncRun` records the error.
- [ ] Given no successful ERP sync of customers and receivables, when the load runs, then it stops before writing and says why.

## Technical constraints

- TypeScript `history-load` module in the backend, not a Python script: the
  `ml/` tests do not run in CI (recommendation of the first-read report,
  ADR 0001).
- Read `.xlsx` with `exceljs` and the CSV with `csv-parse`, pinned versions;
  record the choice in ADR 0010 for the manager to review.
- New additive migration only; never change the applied migrations.
  `SyncRunType.HISTORY_LOAD` already exists. `ReceivableStatus` stays PAID,
  OPEN, and OVERDUE (no enum migration).
- Deterministic, recorded matching; every correction and discard keeps its
  reason (RN-16).
- Spreadsheets are read from `ml/data/raw/` (git-ignored); never edit them.
  Tests use synthetic samples of every problem of the first-read report, never
  real rows, company names, or CNPJs.
- Modules must not import other modules; dependencies are injected so the rules
  are unit-tested without a database.
- Unit tests for parsing and rules, integration tests (Testcontainers) for the
  migration, repository, idempotency, and the "ERP wins" rule.

## Context and references

- PRD: US-011, RN-09, RN-16, RN-17; sections 7.4 and 7.7.
- First-read report: `docs/data/legacy-spreadsheets-profile.md` (F11 Sprint 1,
  `openspec/changes/f11-legacy-profile/`). Volumes: `titulos.csv` 8,313 rows;
  customer register 139 rows; 296 October 2026 receivables in both sources.
- Answers to the Sprint 2 questions (2026-12-01): 3-digit codes are zero-padded
  and checked against the order's customer (35 of 35 match); the ERP status
  wins for `ok` and `Prospect`.
- Manager decision (2026-12-02): `Estornado` receivables are discarded with
  reason "reversed receivable"; no new receivable status.
- ADR 0002 (receivable number key), ADR 0008 (shared credit rule), ADR 0009
  (newer ERP data wins; the ERP always overwrites spreadsheet receivables).
- Known risk, tracked outside this task: the F06 spec ("Legacy receivables
  still count") makes unpaid legacy receivables reduce the available limit. On
  2026-12-02 the ERP held no receivable issued before 2026-10-01, and the load
  stores 624 unpaid receivables issued before October (about R$ 2.9 million,
  118 of 120 customers). Manager decision (2026-12-02): credit and
  current-state screens read only ERP receivables (RN-01, RN-09), in the
  separate task "Credit and current customer state from ERP receivables only"
  (F04, F06). This task does not change. The load runs on a shared database
  only after that task is merged; the churn variables must not treat these
  receivables as overdue; whether DistriLux has real debt from before October
  is asked at the client meeting on 2026-12-07 and blocks nothing.
- Depends on: "First read of the legacy spreadsheets" (Sprint 1); "Model the
  database in Prisma: base entities" (Sprint 1); "Synchronize with the ERP"
  (Sprint 1).
- Unblocks: "Load and clean the orders from the spreadsheets"; "Churn model
  variables".

## Pending decisions

None. Decided by the task owner on 2026-12-02:

- Per-file counts live in additive nullable `SyncRun` columns
  (`itemsLoaded`, `itemsDiscarded`, `itemsPending`), so the US-012 screen reads
  them directly; `itemsRejected` stays discarded + pending. Rejected: deriving
  the split from the load-issue table, and a separate summary table.
- Format conversions keep the original row text once per loaded row and create
  no load issue; only problem corrections create "corrected" load issues. This
  keeps the original (RN-16, first-read report) without thousands of report
  lines. Rejected: one issue per converted cell, and recording nothing.
- A customer-register code repeated with different values (`C0068`, `C0112`)
  maps every row to the same ERP customer, each counted as loaded with a
  "corrected: ERP wins" issue (RN-09; the register only cross-checks the ERP).
  Rejected: both rows pending, and discarding the second row.
- Earlier decisions: `exceljs` for `.xlsx` (ADR 0010, manager reviews in the
  PR); `Estornado` discarded with no new status (manager, 2026-12-02); legacy
  order number in `legacyOrderNumber`; missing customer taken from the legacy
  order when it has a single customer; every row of a key-duplicate conflict
  pending; an October receivable missing from the ERP pending; a successful ERP
  sync required before loading; load issues unique by file, row, and reason;
  `Prospect` without an ERP customer discarded.
