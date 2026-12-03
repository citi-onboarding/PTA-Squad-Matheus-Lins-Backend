## 1. SDD

- [x] 1.1 Write the task `docs/tasks/legacy-orders.md` and resolve every pending decision (F11, US-011, RN-01, RN-09, RN-16)
- [x] 1.2 Write proposal, delta specs (`legacy-history`, `customer-credit`, `order-credit-check`, `order-draft`), design, and tasks
- [x] 1.3 Run `pnpm exec openspec validate f11-legacy-orders --strict`

## 2. Red A: orders load, pure rules

- [x] 2.1 Developer writes parser tests:
  - order dates (ISO with and without time, `dd/mm/yyyy`, `dd.mm.yyyy`);
  - unit prices (`60.87`, integer);
  - quantities (`3`, `2,0`, `19 un`, `2,5`, `0`, `-1`, empty);
  - order statuses (letter case, trailing space, unknown);
  - seller nicknames (every spelling of the spec table, unknown).
- [x] 2.2 Developer writes tests for the orders planner, one per rule of design D3 and per spec scenario:
  - blank and total rows;
  - exact and conflicting duplicates;
  - unreadable values and `Int` range;
  - unknown status;
  - customer by code, by mapping, by name, not in the ERP, no single match;
  - product by code and by description, inactive product, not in the ERP, no single match;
  - unit different from the product unit;
  - ERP seller with known and unknown nickname;
  - recalculated total;
  - cancelled lines and the sales total;
  - original row text;
  - counts (read = loaded + discarded + pending).
- [x] 2.3 Developer writes tests for the suspicious-quantity check (design D4):
  - correction like line 2007 (2500 → 25, issue with typed value, stored value, and reason);
  - typed quantity confirmed;
  - no spreadsheet receivables (cancelled order, ERP receivable with the same order number);
  - tolerance of one cent per installment;
  - inexact division never tried.
- [x] 2.4 Add stubs with the final signatures and run the narrowest command; confirm the new tests fail on assertions

## 3. Red B: orders load, files and database

- [x] 3.1 Developer writes reader tests on a synthetic orders `.xlsx` with every column, header on row 4, numeric and date cells as text, and unexpected columns
- [x] 3.2 Developer writes service tests with in-memory fakes:
  - orders planned after the receivables, with the receivables plan's totals;
  - order-file errors recorded under `legacy-orders`;
  - one SUCCESS run per file;
  - output with the orders line and the sales total in reais, without row contents.
- [x] 3.3 Write the additive migration (`LegacyOrderLine`, `LegacyOrderStatus`, `HistoryLoadFile.ORDERS`), regenerate the Prisma client, and update the base data model column lists, so integration tests fail on assertions instead of missing tables
- [x] 3.4 Developer writes integration tests on Testcontainers Postgres:
  - lines written once;
  - unique order number + product;
  - idempotent second run (same counts, lines, issues, and corrected quantity);
  - stale lines removed;
  - `ORDERS` issues replaced;
  - no portal order, customer, product, or receivable changed;
  - the end-to-end test with synthetic files including the orders sheet.
- [x] 3.5 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail for the expected reason

## 4. Green and Refactor: orders load

- [x] 4.1 Implement the parsers, the orders planner, and the suspicious-quantity check
- [x] 4.2 Implement the reader, repository (`listErpProducts`, seller code of ERP customers, `saveOrderLines` in one transaction with batches), service, and output
- [x] 4.3 Run `pnpm test` and `pnpm test:integration` and confirm every test passes
- [x] 4.4 Refactor without changing behavior; the suites stay green

## 5. Real-data check

- [x] 5.1 On a disposable Postgres (port 55432), apply migrations, run `pnpm sync:erp`, then `pnpm load:history` twice with the files in `ml/data/raw/`
- [x] 5.2 Confirm that, per file, rows read = loaded + discarded + pending, and that the second run gives the same counts
- [x] 5.3 Confirm the corrected quantities are exactly rows 2007, 2165, 3060, 4457, and 10769, with none pending. If not, stop and update the spec to the explicit list (design D4)
- [x] 5.4 Compare the counts with the first-read report and save the output as evidence

## 5a. Duplicate rule fix (2026-12-03)

- [x] 5a.1 SDD: revise the `legacy-history` spec, design D3, the task file, and tasks so copies are compared by the values to store; run `pnpm exec openspec validate f11-legacy-orders --strict`
- [x] 5a.2 Red: developer writes planner tests:
  - another nickname of the same seller;
  - the customer as a name and the product as a description in the copy, with no correction recorded for it;
  - a text-identical copy of an unreadable row;
  - a real difference still in conflict.
- [x] 5a.3 Green: compare candidates by the values to store before the conflict rule
- [x] 5a.4 Refactor without changing behavior; the suites stay green
- [x] 5a.5 Rerun the real-data check (5.1 to 5.4) and compare the duplicate and conflict counts

## 6. Credit from ERP receivables only

- [x] 6.1 Red: developer writes integration and HTTP tests with receivables of both sources:
  - `GET /customers/:code`: limit R$ 50,000.00, ERP open R$ 10,000.00, spreadsheet open R$ 20,000.00 → open R$ 10,000.00 and available R$ 40,000.00;
  - an overdue spreadsheet receivable stays out of the overdue list and amount;
  - `GET /customers`: available limit of the list;
  - `GET /orders/:id`: same available limit and excess as the customer record;
  - credit check: allowed when it fits only without spreadsheet receivables, `CREDIT_LIMIT_EXCEEDED` above the ERP-only limit.
- [x] 6.2 Run the narrowest commands and confirm the new tests fail for the expected reason
- [x] 6.3 Green: add `creditReceivableFilter` to `src/shared/customer-credit.ts` and use it in the customers, orders, and erp-sync repositories; correct the "legacy included" comments
- [x] 6.4 Refactor without changing behavior; run `pnpm test` and `pnpm test:integration`
- [x] 6.5 Confirm `openapi.json` is unchanged (`pnpm verify` contract check)

## 7. Consolidation

- [x] 7.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and `pnpm test:container`
- [x] 7.2 Update ADR 0008 with the ERP-only credit source. If it was accepted meanwhile, write ADR 0011 superseding it. Update the ADR index
- [x] 7.3 Write `docs/changes/f11-legacy-orders.md` from the template and update the index
- [x] 7.4 Review the change with `citi-review-change` and against the task's acceptance criteria
- [x] 7.5 Prepare the pull request with `citi-prepare-pr`
- [ ] 7.6 After the merge, the manager archives this change after `f11-legacy-profile`, `f11-history-load`, `f04-customer-credit-api`, `f05-order-draft`, and `f06-credit-guard`

## 7a. Review fixes (2026-12-03, before 7.5)

- [x] 7a.1 SDD: the preflight requires a successful ERP sync of products; pending order lines record the original value of an unreadable cell, an out-of-range value, and a conflict; the median wording follows design D4. Update the `legacy-history` spec, design D1 and D3, and these tasks; run `pnpm exec openspec validate f11-legacy-orders --strict`
- [x] 7a.2 Red: developer writes tests:
  - service: with successful syncs of customers and receivables but none of products, nothing is written and the load reports the missing products sync;
  - planner: an unreadable date records its text; an out-of-range line records `<quantity> × <unit price>`; a conflicting duplicate records `<order number>|<product code>` on every row of the group.
- [x] 7a.3 Green: add `products` to the preflight entities; pass the original values in the planner
- [x] 7a.4 Refactor without changing behavior; the suites stay green
- [x] 7a.5 Add the rollback note and the new validations to `docs/changes/f11-legacy-orders.md`; rerun `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build` (no new migration, so `pnpm test:container` and the real-data check are not repeated); then tick 7.4

## 7b. Update with main after f07-order-submission (2026-12-03)

- [x] 7b.1 Merge `main`. `f07-order-submission` added `unpaidReceivables` in `orders.repository.ts`, read by `GET /orders/:id` and by the credit check of `POST /orders/:id/submit`; it now uses `creditReceivableFilter`, so the submission also counts only unpaid ERP receivables. Regenerate the Prisma client
- [x] 7b.2 Red: developer writes HTTP tests on `POST /orders/:id/submit` with a spreadsheet receivable in the database and an ERP receivable from the ERP: an order that fits the ERP-only limit is sent; one above it gets `CREDIT_LIMIT_EXCEEDED` with the ERP-only available limit, total, and excess, and becomes CREDIT_BLOCKED. With the status-only filter both fail on `AssertionError`
- [x] 7b.3 Green: with `creditReceivableFilter`, `src/app/order-submission.integration.test.ts` passes
- [x] 7b.4 Rerun the gates and record them in `docs/changes/f11-legacy-orders.md`
