## Why

The legacy orders sheet (`Pedidos 2025-2026 - Comercial.xlsx`, 15,359 lines, one per order item, 2025-01-02 to 2026-09-30) is the only record of what each customer bought before the ERP history starts. The sprint 3 dashboard (F13, F15), the load report (F12), and the churn model need it in the portal database: cleaned, without duplicates, and linked to ERP customers and products (F11, US-011, RN-09, RN-16).

The receivables load now leaves 624 receivables issued before 2026-10-01 as unpaid. That is 428 open and 196 overdue, about R$ 2.9 million in 118 of 120 customers. The ERP holds no receivable before October, so nothing will ever update them. Under the current F04 and F06 rules they would reduce every customer's available credit forever. The manager decided on 2026-12-02 that credit and the customer's current state use ERP receivables only (RN-01 "according to the ERP", RN-09), and that this must ship before any load runs on a shared database.

## What Changes

- `pnpm load:history` also loads the orders sheet, after the customer register and the receivables, without changing the file.
- Each order line is stored in a new legacy order line table, separate from portal orders (PRD 7.1). The table holds:
  - the order number, date, ERP customer, ERP seller, status (INVOICED or CANCELLED), ERP product, quantity, unit price, and line total in integer cents;
  - the original row text (RN-16).
- Cleaning rules:
  - dates in ISO, `dd/mm/yyyy`, and `dd.mm.yyyy` become one date; prices become integer cents; the empty `Total` column is replaced by quantity × unit price;
  - quantities written as `2,0` or `19 un` are read as whole numbers, the latter only when the unit matches the product unit;
  - 5 suspicious quantities are loaded without their extra zeros: rows 2007, 2165, 3060, 4457, and 10769. The correction keeps the typed value, the corrected value, and the reason (the order's receivables confirm it). The other 20 suspicious quantities are loaded as typed;
  - customers are linked by code, or by exactly one ERP company name; products by code, or by exactly one ERP product description;
  - the stored seller is the customer's ERP seller (RN-09); the spreadsheet nickname is kept for history;
  - exact duplicates and total rows are discarded; lines repeating order and product with different values all go to pending;
  - cancelled lines are stored, marked CANCELLED, and excluded from every sales figure.
- Every line ends loaded, discarded, or pending, with its reason; rows read = loaded + discarded + pending; re-running gives the same data and counts (RN-16).
- Credit counts only receivables with `source = ERP` and status OPEN or OVERDUE. This applies to:
  - the available limit and the open and overdue amounts of `GET /customers` and `GET /customers/:code`;
  - their overdue list;
  - the limit and excess of `GET /orders/:id`;
  - the order credit check at submission.

  A spreadsheet receivable never counts, whatever its status. Response shapes and errors are unchanged; only values change.

### Out of scope

- The dashboard, the monthly sales trend, and the load report screen (sprint 3; F12, F13, F15, US-012); any new HTTP route.
- Deleting, changing, or flagging spreadsheet receivables. They stay for history, reports, invoicing (RN-17), and churn.
- Subtracting sent but not yet invoiced orders from the limit, and real debt from before October 2026. Both questions were taken to DistriLux for 2026-12-07.
- Creating portal orders, ERP orders, customers, or products from the spreadsheet; churn variables and training.
- The flaky real-ERP integration test (`erp-client.integration`), which is a separate `fix/` task.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `legacy-history`: adds the loading and cleaning of the legacy orders sheet. The customer and receivable load requirements are unchanged.
- `customer-credit` (F04, change `f04-customer-credit-api`): the credit calculation and the overdue list use only ERP receivables.
- `order-credit-check` (F06, change `f06-credit-guard`): the scenario "Legacy receivables still count" is replaced. Spreadsheet receivables never reduce the available limit at submission.
- `order-draft` (F05, change `f05-order-draft`): the available limit of `GET /orders/:id` counts only ERP receivables, the same value the customer record shows.

These capabilities are defined by changes that are not archived yet. This change must be archived after `f11-legacy-profile`, `f11-history-load`, `f04-customer-credit-api`, `f05-order-draft`, and `f06-credit-guard`.

## Impact

- **Business:** brings 21 months of order lines into the portal, with every line explained, and unblocks the dashboard, the load report, and the churn variables. Available credit stops counting 624 legacy receivables that the ERP no longer tracks. Customers regain about R$ 2.9 million of available limit in total; their ERP debt still counts.
- **API:** the response shapes of `GET /customers`, `GET /customers/:code`, and `GET /orders/:id` and the credit-check outcome are unchanged; only values change. A credit block is still `CREDIT_LIMIT_EXCEEDED` with the available limit, total, and excess. No submission route exists yet, so the 422 mapping belongs to the ERP submission task. `openapi.json` is unchanged.
- **Database:** one additive migration: the legacy order line table and an `ORDERS` value in `HistoryLoadFile`. No change to applied migrations; the credit change needs no migration.
- **Dependencies:** none new; `exceljs` already reads the sheet (ADR 0010).
- **Security and privacy:** the spreadsheet holds company names and stays git-ignored. Logs and test fixtures never contain row contents, company names, or CNPJs.
- **Observability:** the command prints per-file counts, including orders; each run is a `SyncRun`.
- **Documentation:** `docs/changes/f11-legacy-orders.md`; ADR 0008 updated with the ERP-only credit source. If ADR 0008 is accepted first, ADR 0011 supersedes it instead.
