---
title: Load and clean the orders from the legacy spreadsheets
date: 2026-12-02
owners: [Flávio Norberto Marques de Santana]
tags: [F11, US-011, RN-01, RN-09, RN-16, RN-17, history-load, legacy, credit]
related_specs:
  - openspec/changes/f11-history-load/specs/legacy-history/spec.md
  - openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md
  - openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md
  - openspec/changes/f05-order-draft/specs/order-draft/spec.md
related_adrs: [ADR-0002, ADR-0008, ADR-0009, ADR-0010]
---

# Load and clean the orders from the legacy spreadsheets

## Objective

Bring the 15,359 lines (one per order item) of
`Pedidos 2025-2026 - Comercial.xlsx` into the portal database: cleaned, without
duplicates, linked to ERP customers and products, and with cancelled orders
marked, every row explained as loaded, discarded, or pending (RN-16). The ERP
wins every conflict (RN-09).

The task also carries the credit correction decided by the manager on
2026-12-02. The `titulos.csv` load stores 624 receivables issued before
2026-10-01 as unpaid (428 open and 196 overdue, about R$ 2.9 million, in 118 of
120 customers). The ERP holds no receivable before October, so nothing will
ever update them. From now on, available credit and the customer's current
state use only ERP receivables. F11 (US-011), sprint 2, 3 story points.

## Scope

### Included

- A new, additive migration with:
  - a legacy order line table, separate from `Order` (PRD 7.1): one row per
    spreadsheet line, with the order header (number, date, customer, seller,
    status) repeated on each line;
  - a new `ORDERS` value in `HistoryLoadFile`, so order rows get load issues.
- The orders load in the existing `history-load` module, run by
  `pnpm load:history` after customers and receivables, with one `SyncRun`
  (`type = HISTORY_LOAD`) and its counts.
- Dates, prices, quantities, and statuses in one format; total rows and
  duplicates removed; line total recalculated as quantity × unit price.
- Customer, product, and seller linked to the ERP; cancelled orders marked and
  excluded from sales figures; pending rows recorded with their reason.
- Credit from ERP receivables only. This covers the available limit (RN-01);
  the open and overdue amounts and the overdue list in `GET /customers` and
  `GET /customers/:code`; the limit and excess in `GET /orders/:id`; and the
  `checkOrderCredit` check at submission.
- OpenSpec deltas: the F06 scenario "Legacy receivables still count" is
  replaced, and the F04 requirement "Calculate available credit in integer
  cents" is adjusted. ADR 0008 is updated.

### Out of scope / Non-goals

- The dashboard and the monthly sales trend (sprint 3, F13, F15); the load
  report screen and any new HTTP route (US-012, F12).
- Deleting, changing, or flagging spreadsheet receivables. They stay in the
  database for history, reports, invoicing (RN-17), and churn.
- Subtracting sent but not yet invoiced orders from the limit, and handling
  real debt from before October 2026. Both questions were taken to DistriLux
  for 2026-12-07.
- Creating portal `Order` rows, ERP orders, customers, or products from the
  spreadsheet.
- Churn variables and model training (sprint 3).
- Fixing the flaky real-ERP integration test (`erp-client.integration`), which
  is a separate `fix/` task.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | **Legacy order line:** `Nº Pedido` → order number (integer). `Data` → order date as a Recife-midnight date; ISO with or without time, `dd/mm/yyyy`, and `dd.mm.yyyy` are accepted. `Cliente` → ERP customer code: a `C0000` code goes through the customer mapping of the customer load or matches the ERP directly; a company name matches exactly one ERP customer, compared after trimming, lowercasing, removing accents, and collapsing spaces. `Produto` → ERP product code: a `P00000` code that exists in the ERP, or, when empty, exactly one ERP product whose description matches `Descrição` under the same comparison. Inactive products are linked too, because RN-04 applies to new orders only. `Qtd` → positive integer quantity: `2,0` is read as `2`; `19 un` is read as `19` when the unit matches the product unit. `Preço Unit.` → unit price in integer cents (`60.87` → `6087`), the historical price; RN-05 applies only to new orders. Line total → quantity × unit price in cents; the empty `Total` column is ignored. `Vendedor` → stored seller code is the ERP seller of the customer (RN-09). The nickname is translated by the first-read seller table into the ERP seller name and kept for history. `Status` → after trimming, lowercasing, and removing accents: `faturado` → INVOICED, `cancelado` → CANCELLED. The original row text is stored once per loaded line. **Suspicious quantities:** of the 25 lines found by the first read, the 5 at rows 2007, 2165, 3060, 4457, and 10769 are loaded without the extra zeros (row 2007, order 41115, `P00051`: typed 2,500 → 25). A "corrected" load issue records the typed value, the corrected value, and the reason "the order's receivables confirm the corrected quantity" (RN-16). The other 20 are loaded as typed. None is pending. The rule is deterministic: the sum of the order's spreadsheet receivables confirms either the typed quantity or the quantity without the extra zeros. If the real files do not produce exactly these 5 rows, the explicit list of the 5 rows is used. **Load record:** format conversions keep the original row text and create no load issue. Problem corrections create "corrected" load issues with the original and corrected values: customer by name, product by description, suspicious quantity corrected, unknown seller nickname. **Credit:** only receivables with `source = ERP` and status OPEN or OVERDUE enter the available limit, the open and overdue amounts, and the overdue list. A receivable with `source = SPREADSHEET` never enters, whatever its status (RN-01 "according to the ERP", RN-09). A customer without an open or overdue ERP receivable has an available limit equal to the credit limit. |
| Uniqueness | A legacy order line is identified by order number + product code. Lines with the same values to store (ERP customer, ERP product, translated seller, and converted values) load once, and the copies are discarded, whether the copy writes the customer as a code or a name, the product as a code or a description, or the seller with another nickname of the same seller. Lines with the same order number and product but different values all go to pending; none is stored (RN-06 allows one line per product). A load issue is identified by file, row, and reason, so a re-run updates it instead of adding another.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Listing    | Not applicable. No new route; listings of customers and orders keep their filters and ordering.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Update     | Re-running with the same files gives the same database state and the same counts (RN-16). The legacy order lines are only linked to receivables through the spreadsheet receivables' `legacyOrderNumber` (issued up to 2026-09-30). ERP receivables issued in October 2026 whose order number happens to coincide are never linked; this covers the 8 cases of the first read, and none of the 174 cancelled orders has a receivable up to 2026-09-30. Credit reads change values only; the response shapes of `GET /customers`, `GET /customers/:code`, and `GET /orders/:id` stay the same.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Deletion   | The load never deletes or changes customers, products, receivables, or portal orders. Discarded rows: total rows, blank rows, and exact duplicates, each with its reason. Cancelled lines are stored, marked CANCELLED, and excluded from every sales figure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Errors     | A missing file or unexpected columns stops the load before any write and records a FAILURE `SyncRun` (existing behavior). Pending reasons: customer name without a single ERP match; customer code not in the ERP; empty product code without a single ERP description match; product code not in the ERP; quantity that cannot be read as a positive integer, including a unit that differs from the product unit; status other than invoiced or cancelled; date or price that cannot be read; same order and product with different values. Errors are unchanged: a credit block is still `CREDIT_LIMIT_EXCEEDED` with the available limit, total, and excess. No submission route exists yet; its 422 mapping belongs to the ERP submission task. Logs never contain row contents, company names, or CNPJs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Acceptance criteria

- [x] Given the orders file, when the load runs, then the order lines have dates, amounts, codes, and statuses in a single format.
- [x] Given repeated lines or total rows, when the load runs, then they are not loaded twice nor as an order.
- [x] Given a line whose product is identified only by its description, when exactly one ERP product matches, then it is linked to that ERP code and the correction is recorded; with no single match, the line goes to pending.
- [x] Given a line whose customer is a company name matching exactly one ERP customer, when the load runs, then it is linked to that ERP code and the correction is recorded.
- [x] Given cancelled orders, when the load runs, then their lines are marked CANCELLED and excluded from the sales totals of the load.
- [x] Given the load run twice, when checked, then the totals do not change and rows read = loaded + discarded + pending.
- [x] Given line 2007 (order 41115, `P00051`, typed 2,500), when the load runs, then it is loaded with quantity 25 and the correction is recorded with the typed value, the corrected value, and the reason.
- [x] Given a suspicious quantity confirmed as typed by the order's receivables, when the load runs, then it is loaded as typed.
- [x] Given a line whose `Total` column is empty, when the load runs, then its total is quantity × unit price in cents.
- [x] Given quantities `2,0` and `19 un` (unit matching the product), when the load runs, then they are loaded as 2 and 19; with a different unit, the line goes to pending.
- [x] Given a line whose spreadsheet seller differs from the customer's ERP seller, when the load runs, then the stored seller is the ERP seller.
- [x] Given two lines with the same order and product and different values, when the load runs, then both go to pending and neither is stored.
- [x] Given a customer with a limit of R$ 50,000.00, an open ERP receivable of R$ 10,000.00, and an open spreadsheet receivable of R$ 20,000.00, when `GET /customers/:code` is called, then the response is 200 with an open amount of R$ 10,000.00 and an available limit of R$ 40,000.00.
- [x] Given a customer with an overdue spreadsheet receivable, when the customer record is read, then that receivable is not in the overdue list and does not add to the overdue amount.
- [x] Given an order that fits the limit computed with ERP receivables only but would not fit with the spreadsheet ones added, when the credit check runs at submission, then it allows the order (no `CREDIT_LIMIT_EXCEEDED`).
- [x] Given an order above the limit computed with ERP receivables only, when the credit check runs at submission, then it still blocks with `CREDIT_LIMIT_EXCEEDED`, the available limit, total, and excess, and the order becomes CREDIT_BLOCKED.
- [x] Given a draft, when `GET /orders/:id` is called, then its available limit and excess equal what the customer record shows.

## Technical constraints

- Same TypeScript `history-load` module and `exceljs` reader as the customers
  and receivables load (ADR 0010). No new dependency.
- New additive migration only; never change applied migrations. Adding a value
  to `HistoryLoadFile` is additive. The credit change needs no migration.
- Deterministic matching; every correction, discard, and pending keeps its
  reason (RN-16).
- Tests use synthetic samples of every problem of the first-read report, never
  real rows, company names, or CNPJs. The real files are checked only in a
  local throwaway database.
- Credit has one calculation point: `calculateCustomerCredit` in
  `src/shared/customer-credit.ts`. The rule "source = ERP and status OPEN or
  OVERDUE" is defined once there and used by every receivable query that feeds
  credit. Those queries are in `src/modules/customers/customers.repository.ts`,
  `src/modules/orders/orders.repository.ts`, and
  `src/modules/erp-sync/erp-sync.repository.ts`; the last one feeds
  `checkOrderCredit` through `erp-sync.refresh.ts`. Since F07, the credit check
  of `POST /orders/:id/submit` reads `unpaidReceivables` of
  `orders.repository.ts`, which uses the same filter.
- Unit and HTTP tests with receivables of both sources; integration tests for
  the migration, the repository, and idempotency.
- `openapi.json` keeps the same contract. It does not mention receivable
  sources today.
- ADR: update ADR 0008 (still proposed). If it is accepted before this task
  merges, create a new ADR with `supersedes: ADR-0008` instead (ADR 0011 is
  taken by F07, so the next number is 0012).
- No load (customers and receivables, or orders) runs on a shared or production
  database before this task is merged.
- The deltas modify the F04 and F06 specs, which are not archived yet. This
  change must be archived after `f04-customer-credit-api` and
  `f06-credit-guard`.

## Context and references

- PRD: US-011, RN-01, RN-09, RN-16, RN-17; section 7.1 (legacy order, a table
  separate from `Order`). The PRD estimated 9,700 lines; the file has 15,359.
- First-read report: `docs/data/legacy-spreadsheets-profile.md`, orders
  section and seller mapping proposal. Expected counts from it: 5 exact
  duplicates, 22 key-duplicate lines, 363 lines without product code (359
  match by description), 429 customer names (all match one ERP customer), 308
  quantities written as text, 25 suspicious quantities, 580 cancelled lines in
  174 orders.
- Answers to the Sprint 2 questions (2026-12-01, "Respostas às dúvidas da
  Sprint 2"): cancelled orders and suspicious quantities, as in the rules above.
- Manager decision (2026-12-02): credit from ERP receivables only, recorded in
  `docs/tasks/history-load.md` (PR #15).
- Specs: F06 `openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md`
  (scenario "Legacy receivables still count"); F04
  `openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md`;
  `legacy-history` in `openspec/changes/f11-history-load/`.
- ADR 0002, ADR 0008 (shared credit and portfolio rules, proposed), ADR 0009
  (newer ERP data wins), ADR 0010 (history-load module).
- Depends on: "Load and clean customers and receivables from the spreadsheets"
  (PR #15); "Calculate the available limit and expose customer search and
  detail in the API" (done); "Block an order above the limit or of a customer
  who is not active" (done).
- Unblocks: "Churn model variables"; sprint 3 dashboard (F13, F15), load report
  (F12), and model training.

## Pending decisions

None. Decided by the task owner on 2026-12-02 (not critical: internal design,
reversible inside the PR):

- One table row per order line with the header repeated, matching the
  spreadsheet. Rejected: separate header and item tables.
- Suspicious quantities follow a deterministic rule checked against the order's
  receivables. If the real files do not give exactly the 5 rows decided by the
  manager, the explicit list of rows is used.
- The stored seller is the customer's ERP seller. The nickname, translated by
  the first-read table, is kept for history. An unknown nickname creates a
  "corrected" issue and does not make the line pending.
- Cancelled lines carry a status column, and the spec requires every sales
  figure to exclude them. The load summary already shows sales without them.
- Legacy order lines link to receivables only through the spreadsheet
  receivables' `legacyOrderNumber` (up to 2026-09-30).
