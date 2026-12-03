---
change_id: f11-legacy-orders
date: 2026-12-03
status: in-progress
owners: [Flávio Norberto Marques de Santana]
tags:
  [
    f11,
    us-011,
    f04,
    f05,
    f06,
    rn-01,
    rn-09,
    rn-16,
    history-load,
    legacy,
    credit,
  ]
related_adrs: [ADR-0008, ADR-0010]
openspec_change: openspec/changes/f11-legacy-orders/
---

# Load and clean the legacy orders, and count only ERP receivables for credit

## Objective

Load the 15,359 lines of the legacy orders sheet into the portal, cleaned, linked to ERP customers and products, and with every row explained (F11, US-011, RN-16). Make credit follow the ERP only, so receivables loaded from the spreadsheets never count (product manager decision of 2026-12-02, RN-01, RN-09).

## Change made

- **Orders load** (module `history-load`, ADR 0010):
  - `history-load.readers.ts` reads all 11 columns of the orders sheet. A workbook date cell is written as its ISO date (`2025-01-02`), and the original row text is the cell texts joined by `;`.
  - `history-load.parsers.ts` adds pure converters for the order quantity (`n`, `n,0`, `n <unit>`), the order status (invoiced or cancelled), and the seller nickname table.
  - `history-load.orders.ts` (new) is a pure planner that applies the 12 rules of design D3 in order: blank and total rows, same text, unreadable values, customer and product links, unit mismatch, same values to store, conflicts, the suspicious-quantity check (D4), and the seller.
  - `history-load.repository.ts` writes the lines in one transaction: it inserts new lines, updates changed ones, and deletes lines no longer produced, compared by order number and product (D5). It also replaces the `ORDERS` issues and records a `legacy-orders` `SyncRun`.
  - `history-load.service.ts` plans the orders after the receivables of the same run; the receivable totals per order come from that plan. `history-load.output.ts` prints the sales total in reais.
- **Database:** one additive migration, `20261202235000_legacy_order_lines`, with the table `LegacyOrderLine` (unique order number and product), the enum `LegacyOrderStatus`, and the value `ORDERS` of `HistoryLoadFile`.
- **Credit from ERP receivables only:** `src/shared/customer-credit.ts` exports `creditReceivableFilter` (`source = ERP`, status OPEN or OVERDUE). The queries that feed credit use it: `customers.repository.ts` (customer list and record), `orders.repository.ts` (`unpaidReceivables`, read by `GET /orders/:id` and by the credit check of `POST /orders/:id/submit` from F07), and `erp-sync.repository.ts` (credit check). `calculateCustomerCredit` is unchanged.
- **Update with `main` after `f07-order-submission` (2026-12-03):** F07 reads the submission credit through `unpaidReceivables`, which filtered by status only. It now uses `creditReceivableFilter`, and two HTTP tests on `POST /orders/:id/submit` cover receivables of both sources.
- **Duplicate rule revised on 2026-12-03:** the first real-data run sent 36 lines to pending as conflicts that differed only in how they were written. Copies are now compared by the values to store (rule 8 of D3), after a spec update and a new Red, Green, Refactor cycle.

## Resulting behavior

- `pnpm load:history` loads the orders sheet after the customers and the receivables and prints `legacy-orders: read N, loaded N, discarded N, pending N, sales R$ …`. Rows read always equal loaded + discarded + pending, and a second run gives the same result and the same table.
- Each loaded line keeps one format: date at Recife midnight, quantity as an integer, prices in integer cents, status `INVOICED` or `CANCELLED`, and the original row text.
- Customers written as a company name and products written as a description are linked when exactly one ERP record matches, and each link is recorded as a correction. Otherwise the line stays pending (`no_single_erp_customer`, `no_single_erp_product`, `customer_not_in_erp`, `product_not_in_erp`).
- Each line takes the customer's ERP seller. A known nickname is stored as the seller's name, and an unknown one is recorded as a correction.
- Every pending order line keeps the original value that caused it: the first unreadable cell, `<quantity> × <unit price>` for a value outside the integer range, or `<order number>|<product code>` for a conflict.
- A copy of an earlier line is discarded as `exact_duplicate`, also when it writes the customer, the product, or the seller in another way. Lines with the same order and product but different values all stay pending as `conflicting_duplicate`.
- A quantity above 10 times the product's median is corrected only when the order's spreadsheet receivables confirm the corrected value; it is recorded as `quantity_corrected`.
- Cancelled lines are stored and kept out of the sales total.
- `GET /customers`, `GET /customers/:code`, `GET /orders/:id`, the order credit check, and the credit check of `POST /orders/:id/submit` count only unpaid ERP receivables. For example, with a limit of R$ 50.000,00, R$ 10.000,00 open in the ERP, and R$ 20.000,00 open in the spreadsheets, the available credit is R$ 40.000,00 everywhere. An order of R$ 35.000,00 is allowed, and one of R$ 45.000,00 is blocked with `CREDIT_LIMIT_EXCEEDED` and an excess of R$ 5.000,00.

## Impact

- **Credit values change, response shapes do not.** Available credit rises for customers whose only unpaid receivables came from the spreadsheets. `openapi.json` is unchanged. Real debt from before 2026-10-01, if any, must be in the ERP to count (question for DistriLux on 2026-12-07).
- **ADR 0008** (proposed) was complemented with the ERP-only rule, its reasons, and the rejected alternatives. Its author, Eduardo Feliciano, should review the addition.
- **Specs:** this change modifies `customer-credit` (F04), `order-credit-check` (F06), and `order-draft` (F05), and the F06 scenario "Legacy receivables still count" is replaced. It must be archived after `f11-legacy-profile`, `f11-history-load`, `f04-customer-credit-api`, `f05-order-draft`, and `f06-credit-guard`.
- **Database:** one additive migration; nothing references `LegacyOrderLine` yet. Sprint 3 (dashboard and churn) reads it.
- No load runs on a shared or production database before this change is merged.
- **Rollback:** reverting the filter in `src/shared/customer-credit.ts` restores the previous credit values. The migration is additive and can stay; legacy order lines feed nothing yet, so they can stay or be removed with a scoped delete.
- **History load preflight:** the load now also requires a successful ERP sync of products, because order lines link to ERP products. Without it, the load stops before writing anything.

## Validations executed

- Red A (parsers and planner): `pnpm exec vitest run src/modules/history-load`: 75 failed, every one an `AssertionError`, and 13 negative cases passed on stubs. Green A and Refactor A: `Tests 146 passed (146)`; `pnpm test` `Tests 573 passed (573)`.
- Red B (reader, repository, service, output, migration): `pnpm test` 10 failed (6 `AssertionError` and 4 `.rejects` assertions), 570 passed; `pnpm test:integration` 7 of the new tests failed on `AssertionError`, and the real-ERP test `erp-client.integration` failed once (see Implementation notes). Green B and Refactor B: module `Tests 246 passed (246)`, `pnpm test` `Tests 580 passed (580)`, `pnpm test:integration` `Tests 142 passed (142)`.
- Duplicate rule fix: Red `pnpm exec vitest run src/modules/history-load/history-load.orders.test.ts` `Tests 2 failed | 50 passed (52)`, both `AssertionError`. Green and Refactor: `Tests 52 passed (52)`; module `Tests 250 passed (250)`; `pnpm test` `Tests 584 passed (584)`; history-load integration `Tests 19 passed (19)`.
- Credit from ERP receivables: Red `pnpm exec vitest run --config vitest.integration.config.ts src/app/customers.integration.test.ts src/app/order-credit-check.integration.test.ts` `Tests 6 failed | 28 passed (34)`, every failure an `AssertionError` on values (for example available `2000000` instead of `4000000`). Green: `Tests 34 passed (34)`. Refactor: `pnpm test` `Tests 584 passed (584)`, `pnpm test:integration` `Tests 147 passed (147)`.
- Review fixes (products sync in the preflight, original values of pending order lines): Red `pnpm exec vitest run src/modules/history-load/history-load.service.test.ts src/modules/history-load/history-load.output.test.ts src/modules/history-load/history-load.orders.test.ts` `Tests 12 failed | 63 passed (75)`, every failure an `AssertionError`. Green: `Tests 75 passed (75)`; module `Tests 253 passed (253)`; `pnpm test` `Tests 587 passed (587)`; history-load integration `Tests 19 passed (19)`. No refactoring was needed.
- Gates after the review fixes, on 2026-12-03:
  - `pnpm verify`: `Test Files 34 passed (34)`, `Tests 587 passed (587)`; architecture `Tests 3 passed (3)`; `Totals: 13 passed, 0 failed (13 items)`; OpenAPI and skills checks pass.
  - `pnpm test:coverage`: `Tests 587 passed (587)`; `All files | 98.14 | 97.29 | 98.18 | 98.02`.
  - `pnpm build`: exit 0.
  - `pnpm test:integration`: `Test Files 1 failed | 11 passed (12)`, `Tests 1 failed | 146 passed (147)`. The failure is the pre-existing real-ERP test `src/shared/erp/erp-client.integration.test.ts` "listReceivables returns every record reported by the ERP" (`TypeError: actual value must be number or bigint, received "undefined"`; see Implementation notes). Run alone it passes: `Tests 11 passed (11)`.
  - `pnpm test:container` and the real-data check were not repeated: there is no new migration, and no count of the real files changes.
- Final gates before the review, on 2026-12-03:
  - `pnpm format:check`: `All matched files use Prettier code style!`
  - `pnpm verify`: typecheck and lint clean; `Test Files 34 passed (34)`, `Tests 584 passed (584)`; architecture `Tests 3 passed (3)`; `openspec validate --all --strict` `Totals: 13 passed, 0 failed (13 items)`; OpenAPI and skills checks pass, `openapi.json` unchanged.
  - `pnpm test:coverage`: `Tests 584 passed (584)`; `All files | 98.14 | 97.29 | 98.18 | 98.02`.
  - `pnpm test:integration`: `Test Files 12 passed (12)`, `Tests 147 passed (147)`.
  - `pnpm build`: exit 0.
  - `pnpm test:container`: every migration applied, including `20261202235000_legacy_order_lines`; `Production container smoke test passed.`
  - `pnpm exec openspec validate f11-legacy-orders --strict`: `Change 'f11-legacy-orders' is valid`.
- Real files on a disposable Postgres (port 55432), after `pnpm sync:erp` (`customers: SUCCESS (read 120, rejected 0)`, `products: SUCCESS (read 60, rejected 0)`, `receivables: SUCCESS (read 516, rejected 0)`):
  - first run, 2026-12-03, twice with the same result: `legacy-orders: read 15359, loaded 15307, discarded 12, pending 40, sales R$ 28.133.819,12`, with 36 `conflicting_duplicate` lines, which led to the duplicate rule fix;
  - after the fix, twice with the same result: `legacy-customers: read 139, loaded 125, discarded 13, pending 1`; `legacy-receivables: read 8313, loaded 7955, discarded 340, pending 18`; `legacy-orders: read 15359, loaded 15325, discarded 30, pending 4, sales R$ 28.151.120,65`;
  - order issues: `exact_duplicate` 30, `conflicting_duplicate` 0, `no_single_erp_product` 4, `customer_by_name` 428, `product_by_description` 357, and `quantity_corrected` 5. The corrected rows are exactly the five reported by the manager: 2007 (2500 → 25), 2165 (3500 → 35), 3060 (3000 → 30), 4457 (1700 → 17), and 10769 (2600 → 26);
  - 15,325 lines: 14,747 invoiced in 4,640 orders and 578 cancelled in 174 orders.

## Related artifacts

- [Proposal](../../openspec/changes/f11-legacy-orders/proposal.md)
- Specifications: [legacy-history](../../openspec/changes/f11-legacy-orders/specs/legacy-history/spec.md), [customer-credit](../../openspec/changes/f11-legacy-orders/specs/customer-credit/spec.md), [order-credit-check](../../openspec/changes/f11-legacy-orders/specs/order-credit-check/spec.md), [order-draft](../../openspec/changes/f11-legacy-orders/specs/order-draft/spec.md)
- [Design](../../openspec/changes/f11-legacy-orders/design.md)
- [Tasks](../../openspec/changes/f11-legacy-orders/tasks.md)
- [ADR 0008: Share customer credit and portfolio rules](../adr/0008-shared-credit-and-portfolio-rules.md) (complemented by this change)
- [ADR 0010: History load module](../adr/0010-history-load-module.md)
- [f11-history-load change summary](f11-history-load.md)

## Usage

1. Copy `Clientes - Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`, and `titulos.csv` byte for byte into `ml/data/raw/`.
2. Make sure an ERP sync of customers, products, and receivables has succeeded (`pnpm sync:erp`).
3. Run `pnpm load:history`, or `pnpm load:history <folder>`, when no ERP sync is running.
4. Read the result in `SyncRun` (entity `legacy-orders`), `HistoryLoadIssue` (file `ORDERS`), and `LegacyOrderLine`.

The credit change needs no step: it applies to the existing endpoints and to the credit check.

## Implementation notes

- The first-read report expected about 5 exact duplicates and 22 conflicts. The first run gave 12 and 36 because copies were compared as written. With the revised rule there are 30 exact duplicates and no conflicts: the 36 lines were 18 pairs of the same line written differently.
- `2,0` and `19 un` (with the product's unit) are format conversions, like dates: no issue is recorded for them. A quantity with another unit stays pending as `unreadable_quantity`.
- The suspicious-quantity rule is deterministic (design D4). If future files no longer give exactly the manager's rows, the spec says to switch to an explicit list, not to adjust the rule.
- `sellerCode` is copied at load time. Sprint 3 decides whether portfolio views use it or the customer's current seller.
- Pre-existing flaky test, not changed here: the real-ERP test `src/shared/erp/erp-client.integration.test.ts` can hit the ERP per-minute limit inside the full integration run (see the `f11-history-load` summary). It failed during Red B and in the full integration run after the review fixes, and passed when run alone.
