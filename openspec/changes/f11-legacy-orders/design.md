## Context

The `history-load` module (change `f11-history-load`, ADR 0010) already reads the three legacy files, checks their headers, plans the customer register and the receivables in pure functions, and writes each file in one transaction with its `SyncRun`. The orders sheet is read today only for two columns (`Nº Pedido`, `Cliente`), to build the legacy order → customer index used by the receivables.

The receivables that feed credit are read in three places:

- `src/modules/customers/customers.repository.ts` (`listUnpaid`) for `GET /customers` and `GET /customers/:code`;
- `src/modules/orders/orders.repository.ts` (`readOrder`) for `GET /orders/:id`;
- `src/modules/erp-sync/erp-sync.repository.ts` (`saveCustomerWithReceivables`) for the submission credit check, through `erp-sync.refresh.ts`.

All three filter by status OPEN and OVERDUE only, and all three feed `calculateCustomerCredit` in `src/shared/customer-credit.ts`. See proposal.md for the motivation.

## Goals / Non-Goals

**Goals:**

- Load the orders sheet with the same flow as the other files: preflight, pure plan, one write transaction, a `SyncRun`, and load issues.
- Keep every rule deterministic and unit-testable without a database.
- Define the "ERP receivables only" credit rule once, and use it in every query that feeds credit.

**Non-Goals:**

- No change to the receivable or customer-register rules, except reading more columns of the orders sheet.
- No read API for legacy order lines; sprint 3 adds it.
- No change to response schemas or to `openapi.json`.

## Decisions

### D1. Module additions

- `history-load.readers.ts`: `readOrders` reads every column of the orders sheet (`Nº Pedido`, `Data`, `Cliente`, `Vendedor`, `Produto`, `Descrição`, `Qtd`, `Un`, `Preço Unit.`, `Total`, `Status`). Each cell is still read as text, and the rows are validated with Zod.
  - In the real sheet, 14,877 of the 15,359 `Data` cells are workbook dates, which `exceljs` returns as UTC midnight. The reader writes a date cell as its ISO date (`2025-01-02`), because the full ISO instant ends in `Z`, which the date parser does not read. Order numbers, quantities, and prices are numeric cells and are written as their plain number text.
  - The original row text of an order line is its cell texts in column order, separated by `;`, because a workbook row has no text line of its own.
- The order index keeps using the same rows, so the sheet is read once.
- `history-load.parsers.ts` gets new pure converters:
  - order date (adds `dd.mm.yyyy`);
  - unit price to cents;
  - quantity (`n`, `n,0`, `n <unit>`);
  - order status;
  - seller nickname → ERP seller name (the table of the spec).

  Company names and product descriptions use the existing `normalizeText`.

- `history-load.orders.ts` (new): a pure planner. Its inputs are:
  - the order rows;
  - the ERP customers (code, company name, seller code);
  - the ERP products (code, description, unit);
  - the customer mapping planned from the register;
  - the receivable totals per legacy order number.

  It returns the line writes, the load issues, the counts, and the sales total.

- `history-load.repository.ts`:
  - `listErpProducts`;
  - the ERP customer read also returns `sellerCode`;
  - `saveOrderLines(plan, run)` writes in one transaction with the `ORDERS` issues and the `SyncRun`.
- `history-load.service.ts`: after the receivables, plans and writes the orders. The receivable totals per order come from the receivables plan of the same run, as the loaded rows with a legacy order number. The database is not read again, so the order check sees exactly what was just written.
- `history-load.output.ts`: adds the `legacy-orders` line and the sales total in reais (`R$ 1.234,56`, RN-13).
- The preflight also requires a successful ERP sync of `products`, because order lines link to ERP products (added after the review on 2026-12-03). Without it, every order line would go to pending and the load would still end as SUCCESS.
- Order-file read errors are recorded under the new entity `legacy-orders`. Today they are recorded under `legacy-receivables`, the load that used to need them.

Rejected: a separate module or command for the orders. The flow, the readers, the preflight, and the issues table are the same, and the suspicious-quantity rule needs the receivables plan of the same run.

### D2. New table and enum value (one additive migration)

| Object                    | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LegacyOrderLine` (new)   | `id`; `orderNumber` Int; `rowNumber` Int; `orderedAt` DateTime (Recife midnight, the receivable convention); `customerCode` → `Customer.code`, `onDelete: Restrict`; `sellerCode` String (ERP seller of the customer); `legacySellerName` String?; `productCode` → `Product.code`, `onDelete: Restrict`; `quantity` Int; `unitPriceCents` Int; `totalCents` Int; `status` `LegacyOrderStatus`; `rowText` String; `updatedAt`. Unique (`orderNumber`, `productCode`); indexes on `customerCode` and `orderedAt`. |
| `LegacyOrderStatus` (new) | `INVOICED`, `CANCELLED`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `HistoryLoadFile`         | new value `ORDERS`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

- The table holds one row per spreadsheet line, with the header repeated on each line (decided with the task owner, D1 of the task). The dashboard and churn read lines by customer and date, so no join is needed.
- `sellerCode` is copied at load time. Sprint 3 decides whether portfolio views use it or the customer's current seller.
- `totalCents` is stored, not computed when read, so sales queries can sum it directly. It must stay within `Int`: a larger value sends the line to pending `unreadable_value`.

Rejected:

- Separate header and item tables: one more join, and header conflicts between lines of one order would need their own rules.
- Reusing `Order` and `OrderItem` with a legacy source: PRD 7.1 asks for a separate table, and portal orders carry statuses, a submission key, and status history that do not apply to history.

### D3. Order line rules, in order

For each row, the first matching rule decides:

1. All cells empty → discarded `blank_row`.
2. `Nº Pedido` not a number and a cell starting with `total` → discarded `total_row`.
3. Same text as an earlier row → discarded `exact_duplicate`. This also discards copies of rows that later rules would send to pending.
4. Unreadable order number, date, quantity, or price → pending `unreadable_value`, with the text of the first unreadable cell in that order as the original value. A value outside the `Int` range → pending `unreadable_value`, with `<quantity> × <unit price>` as the original value. A status other than invoiced or cancelled → pending `unknown_status`.
5. Customer:
   - a code goes through the register mapping or the ERP; a code not in the ERP → pending `customer_not_in_erp`;
   - a name matching exactly one ERP company name links, with a `CORRECTED` `customer_by_name` issue;
   - otherwise → pending `no_single_erp_customer`.
6. Product:
   - a code in the ERP links; a code not in the ERP → pending `product_not_in_erp`;
   - an empty code with a description matching exactly one ERP product links, with a `CORRECTED` `product_by_description` issue;
   - otherwise → pending `no_single_erp_product`.
7. Quantity with a unit different from the product unit (compared case-insensitively) → pending `unreadable_quantity`.
8. Same values to store as an earlier row that reached this step → discarded `exact_duplicate`. The values are the order number, date, ERP customer, ERP product, quantity, unit price, status, and legacy seller name (the normalized nickname when unknown). The copy's corrections (customer by name, product by description) are not recorded, because the copy is not loaded.
9. Rows that reach this step and share order number and product (resolved code) but have other values → every row of the group pending `conflicting_duplicate`, with `<order number>|<product code>` as the original value.
10. Suspicious quantity (D4) → loaded as typed, or corrected with a `CORRECTED` `quantity_corrected` issue.
11. Seller: the customer's ERP seller. The nickname is translated, or an unknown nickname adds a `CORRECTED` `unknown_seller_nickname` issue.
12. Otherwise loaded.

Rule 8 compares stored values, not the typed cells (revised 2026-12-03). In the first real-data run, 30 of the 36 lines sent to pending as conflicts differed only in how they were written: another nickname of the same seller, the customer as a code in one row and a name in the other, or the date, status, or description format. Another 6 differed in the product written as a code or a description.

`2,0` and `19 un` (with the product unit) are format conversions, like dates: the original row text is kept and no issue is created. This avoids 308 noise lines in the report, as decided for date formats in `f11-history-load`.

### D4. Suspicious quantity check

- The median quantity per product is computed over the rows that reach step 10.
- A quantity is a candidate when it is above 10 × that median, the threshold of the first-read report.
- The order total is computed over the order's INVOICED rows that reach step 10.
- The receivables total of an order and its installment count come from the receivables plan: loaded rows whose legacy order number is the order number. A reversed receivable is never loaded, so it never counts.
- An order without spreadsheet receivables confirms nothing, so its quantities stay as typed. This covers the cancelled orders and the October ERP receivables with coinciding numbers: those are ERP rows, never in the plan.
- A quantity is confirmed when `|receivables total − order total| ≤ installment count` cents.
- The typed quantity is tried first. Then quantity / 10, / 100, and / 1000, only when the division is exact.
- When the real files do not give exactly rows 2007, 2165, 3060, 4457, and 10769 as corrected, with no other change, coding stops. The spec is then updated to the manager's explicit list (SDD), and the rule is not adjusted until it happens to fit.

### D5. Idempotency of order lines

- The plan is compared with the stored lines by (`orderNumber`, `productCode`). New lines are inserted in batches of 1000, changed lines are updated, and stored lines no longer in the plan are deleted.
- Unlike spreadsheet receivables, nothing references legacy order lines and they never feed credit. Deleting them keeps the table equal to the last run.
- Issues reuse `replaceIssues` for `ORDERS`.

Rejected: delete all and reload. It is simpler, but ids change on every run and the table is empty for a moment.

### D6. One definition of the credit receivables

- `src/shared/customer-credit.ts` exports `creditReceivableFilter = { source: "ERP", status: { in: ["OPEN", "OVERDUE"] } }`.
- The three repository queries of the Context use it instead of their own status filter.
- `calculateCustomerCredit` stays the only calculation. Its input is, by construction, ERP receivables only.
- The comments that say "ERP and legacy alike" or "legacy ones included" in `erp-sync.repository.ts` and `erp-sync.refresh.ts` are corrected.

Rejected: adding `source` to `CreditReceivable` and filtering inside the calculation. That rule would be unit-testable without a database, but it reads spreadsheet rows only to drop them, and the task asks for the filter in the queries. The integration and HTTP tests cover each query with receivables of both sources.

Modules still import only `src/shared`, so no module imports another.

### D7. ADR

- ADR 0008 (still proposed) is updated: available credit and the overdue list count only ERP receivables. It gets the reason (RN-01 "according to the ERP", RN-09, no ERP receivable before 2026-10-01) and the rejected alternative (counting legacy unpaid receivables).
- If ADR 0008 is accepted before this change merges, ADR 0011 supersedes it instead.
- The new table stays inside the history-load module decision of ADR 0010, so no new ADR is needed for it.

## Risks / Trade-offs

- [The suspicious-quantity rule does not reproduce the manager's 5 rows on the real files] → coding stops and the spec moves to the explicit list (D4). The real-data run before the PR is the check.
- [`ALTER TYPE ... ADD VALUE` restrictions in PostgreSQL] → the value is added in its own migration statement and is not used in the same migration. PostgreSQL 12+ allows this inside a transaction. The container test runs the migration from scratch.
- [Available credit rises for 118 customers once deployed] → this is the manager's decision. Real debt before October is a question for DistriLux on 2026-12-07; if it exists, the ERP must hold it.
- [Name and description matching links the wrong record] → only exact matches after normalization, and only when exactly one ERP record matches; every link is recorded as a correction (RN-16).
- [Large transaction for about 15,300 lines] → batched writes and the raised timeout of the receivables write; measured on the real files.
- [An ERP sync runs during the load] → the existing preflight refuses a running sync. Order lines do not overlap ERP data, so `ErpChangedError` is not needed for this file.

## Migration Plan

- One additive migration: the `LegacyOrderLine` table, the `LegacyOrderStatus` enum, and the `ORDERS` value of `HistoryLoadFile`. No backfill.
- The credit change has no migration and goes live with the deploy. It changes values only, not response shapes.
- Rollback: legacy order lines are owned by the load; a corrective migration or a scoped delete removes them. The credit filter rolls back with the code.
- No load runs on a shared or production database before this change is merged.
- Archive after `f11-legacy-profile`, `f11-history-load`, `f04-customer-credit-api`, `f05-order-draft`, and `f06-credit-guard`, whose capabilities this change modifies.
