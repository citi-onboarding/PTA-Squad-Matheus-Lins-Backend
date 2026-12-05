## Why

DistriLux's history before October 2026 lives only in hand-filled legacy spreadsheets, and the ERP holds no receivable issued before 2026-10-01. The first read of those spreadsheets (F11 sprint 1) measured every problem and proposed a treatment; this change loads the legacy customer register (to cross-check it with the ERP) and the receivables of `titulos.csv` into the portal database, cleaned and linked to ERP customer codes, so the orders load and the churn model have a trustworthy history (F11, US-011, RN-09, RN-16, RN-17).

## What Changes

- A `pnpm load:history` command loads, in this order, the customer register and the receivables, reading `Clientes - Comercial.xlsx`, `titulos.csv`, and, only to know each legacy order's customer, `Pedidos 2025-2026 - Comercial.xlsx` from `ml/data/raw/`, without changing the files.
- Customer register: each row is matched to an ERP customer by code, or, without a code, by exactly one ERP company name, and recorded in a new customer mapping. No customer is created or changed; the ERP status wins, including for legacy `ok` and `Prospect`.
- Receivables: stored with `source = SPREADSHEET`, with dates, amounts in integer cents, installments (`n/m`), and statuses (PAID, OPEN, OVERDUE) in one format. Rules:
  - off-pattern customer codes become `C` plus 4 digits; a 3-digit code is zero-padded and must match the customer of the legacy order;
  - a missing customer is taken from the legacy order when that order has a single customer;
  - duplicates (same values after format conversion) load once; rows repeating a number with different values, including another installment, go to pending; a reversal does not count as a repeat;
  - receivables issued from 2026-10-01 are never loaded from the spreadsheet: the ERP wins, and one missing from the ERP goes to pending;
  - a number already stored from the ERP is never overwritten (RN-09);
  - `Estornado` receivables are discarded with reason "reversed receivable" (not debt, RN-01; not invoicing, RN-17);
  - the legacy order number is kept in a new `legacyOrderNumber`, only up to 2026-09-30.
- Every row ends loaded, discarded, or pending; discards, pendings, and problem corrections are recorded with their reason and original value, and each loaded receivable keeps its original row text (RN-16). Per file, rows read = loaded + discarded + pending.
- One `SyncRun` of type HISTORY_LOAD per file, with rows read, loaded, discarded, and pending. A missing file, unexpected columns, or no previous successful ERP sync stops the load before any write.
- Re-running with the same files leaves the same data and counts (RN-16).

### Out of scope

- Loading orders and order items, and mapping seller nicknames (task "Load and clean the orders from the spreadsheets").
- The load report screen and any HTTP route (US-012).
- How credit, overdue lists, and dashboards read receivables (F04, F06). Unpaid legacy receivables count in the available limit under the existing F06 rule; decided by the manager on 2026-12-02: credit and current-state screens read only ERP receivables (RN-01, RN-09), in the separate task "Credit and current customer state from ERP receivables only" (F04, F06); spreadsheet receivables stay for history, the load report, invoicing, and churn. The load runs on a shared database only after that task is merged.
- Editing or re-saving the original spreadsheets; creating customers from the legacy register (PRD 7.7).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `legacy-history`: grows from profiling the legacy spreadsheets to loading and cleaning the customer register and the receivables, with the load record, counts, and idempotency. Requirements are added; the profiling requirements are unchanged.

## Impact

- **Business:** brings 21 months of receivables into the portal with every row explained; unblocks the orders load and the churn model variables. Unpaid legacy receivables will reduce available credit (existing F06 rule) once loaded.
- **API:** none; no route or OpenAPI change.
- **Database:** one additive migration: a load-issue table, a customer mapping table, the original row text of loaded receivables, a nullable `Receivable.legacyOrderNumber`, and nullable `SyncRun` counts for loaded, discarded, and pending rows. Applied migrations and `ReceivableStatus` are unchanged.
- **Dependencies:** `exceljs` to read `.xlsx` and `csv-parse` to read the CSV, pinned; recorded in ADR 0010.
- **Security and privacy:** the spreadsheets hold CNPJs and names and stay git-ignored; logs and test fixtures never contain row contents, company names, or CNPJs.
- **Observability:** the command prints only per-file counts and errors; each run is a `SyncRun`.
- **Documentation:** `docs/changes/f11-history-load.md` and ADR 0010 (history-load module, readers, and load tables).
