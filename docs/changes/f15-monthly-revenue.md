---
change_id: f15-monthly-revenue
date: 2026-12-09
status: in-progress
owners: [Flávio Norberto Marques de Santana]
tags: [F15, US-015, RN-08, RN-09, RN-13, RN-17, dashboard]
related_adrs: [ADR-0021, ADR-0013, ADR-0010]
openspec_change: openspec/changes/f15-monthly-revenue/
---

# Monthly revenue evolution with detail by seller and category

## Objective

Let the manager see the revenue of every month since January 2025 without
counting October 2026 twice, and explain a chosen month by seller and by
product category (F15, US-015). This change delivers the API; the "Evolução"
section of `/painel` is built in the web repository from this contract.

## Change made

- `GET /dashboard/monthly-revenue?from=YYYY-MM&to=YYYY-MM` and
  `GET /dashboard/monthly-revenue/:month` in the existing `dashboard` module,
  for MANAGER and FINANCE only. The module still imports no other module.
- New pure files `dashboard.month.ts` (Recife month arithmetic and the source
  of a month) and `dashboard.allocation.ts` (the allocation of a receivable over
  its origin order items, computed in `BigInt`).
- The repository reuses the weekly revenue filter (RN-17) and reads each
  response inside one `RepeatableRead` transaction:
  - the list reads the issue instant and amount of the receivables of the range
    and the last receivables sync; the service buckets them by Recife month;
  - the detail reads the receivables of the month with the customer's current
    seller, the `INVOICED` legacy lines of their legacy orders, and the portal
    orders of their ERP order numbers with items and product categories. Orders
    are matched in memory by order number and customer, and only within the
    receivable's own source (ADR 0021).
- The range rules are applied by Zod schemas built per request from the clock,
  so a range error is a 400 Problem Details like any other validation error.
- Refactor without behavior change: the weekly and monthly totals share one
  ordering helper, the last-sync query became one function, and the Recife
  offset is one constant shared by the week and month files. The weekly
  `SellerRevenue` OpenAPI schema is now the same constant used by the month
  detail; its shape did not change.
- `openapi.json` was regenerated: 264 lines added, none removed.
- No migration and no new dependency.

## Resulting behavior

- Without `from` and `to`, the list covers `2025-01` to the current month in
  `America/Recife`, one entry per month in ascending order, including months
  without revenue with `totalCents` 0.
- Each month carries `source`: `SPREADSHEET` before `2026-10`, `ERP` from
  `2026-10` on. A receivable of October 2026 counts once.
- A receivable issued at 23:30 in Recife on the last day of a month counts in
  that month.
- `lastSyncAt` is the end of the last successful ERP receivables sync, or
  `null`.
- The detail of a month returns `totalCents`, `bySeller` (current seller,
  `sellerName` equal to `sellerCode`), and `byCategory`. Both breakdowns add up
  to `totalCents`, leave out zero groups, and are ordered by total descending,
  then by code or category.
- A receivable is split over its origin order items in proportion to their
  value, each share rounded down, with the remaining cents on the largest item
  and the lowest product code on a tie. Cancelled legacy lines are left out.
- A receivable without origin order items, with only cancelled legacy lines, or
  whose ERP order number belongs to a portal order of another customer goes to
  `"Sem categoria identificada"`. An ERP order number equal to a legacy order
  number never uses the legacy lines.
- A malformed month, a repeated parameter, `from` after `to`, a month before
  `2025-01`, or a month after the current one returns 400; a request without a
  session returns 401; SELLER and ADMIN receive 403 (RN-08).

## Impact

- **API:** two new read-only routes under `/dashboard`. The weekly revenue and
  overdue customers routes, and their OpenAPI contract, are unchanged.
- **Web:** the "Evolução" section of `/painel` (web repository, separate change
  and pull request) consumes this contract.
- **Database:** reads only; no schema change.
- **Data:** in the 2026-12-09 data no portal order had an ERP order number, so
  the categories of 2026-10 to 2026-12 are all `"Sem categoria identificada"`
  until ERP order items are synchronized in a separate task (ADR 0021).
- **Security and privacy:** access is enforced by the API (RN-08); the request
  log already drops the query string of `/dashboard` paths; nothing is logged
  per customer.
- **Compatibility and risk:** additive change; rollback is the previous image.

## Validations executed

Run on 2026-12-09 on branch `feat/f15-monthly-revenue`, uncommitted against
`origin/main` (08310fd). The outputs are kept in
`openspec/changes/f15-monthly-revenue/evidence/`.

- `pnpm format:check`: `All matched files use Prettier code style!` (exit 0).
- `pnpm verify` (exit 0):
  - typecheck and lint passed;
  - unit tests: `Test Files 57 passed (57)`, `Tests 1265 passed (1265)`;
  - architecture tests: `Test Files 1 passed (1)`, `Tests 3 passed (3)`;
  - `openspec validate --all --strict --no-interactive`:
    `Totals: 28 passed, 0 failed (28 items)`, including
    `change/f15-monthly-revenue`;
  - `openapi:check` and `skills:check` passed.
- `pnpm test:coverage` (exit 0): `Tests 1265 passed (1265)`; `All files`
  96.85% statements, 93.33% branches, 97.72% functions, 96.92% lines. The
  coverage report includes only `src/shared/**`, which this change does not
  touch; the dashboard files are covered by their unit, route, and integration
  tests.
- `pnpm build` (exit 0).
- `ERP_API_KEY= pnpm test:integration` (exit 0):
  `Test Files 24 passed | 1 skipped (25)`,
  `Tests 383 passed | 11 skipped (394)` in 309 s, including the 10 new monthly
  repository tests and the 8 weekly ones on PostgreSQL. The skipped file is the
  live-ERP client suite, skipped on purpose to save ERP quota.
- `pnpm test:container`: not run; no migration, Dockerfile, health check, or
  delivery change.
- TDD evidence:
  - Red A: 39 new tests failed on assertions (month, allocation, service);
  - Red B: 31 route tests failed with 404 and 8 integration tests failed on
    assertions;
  - in both phases the first run used stubs that threw `Not implemented.`; the
    stubs were changed to neutral values so that every failure was an
    assertion;
  - Green and Refactor: all of them passed.
- Performance (task 5): see Implementation notes.

### Rerun after merging `origin/develop` (2026-12-10)

The branch was 26 commits behind `develop` and the pull request was
conflicting. `origin/develop` (b1bce19) was merged in; the only conflicts were
the `docs/adr/README.md` and `docs/changes/README.md` indexes. `develop`
already held ADR 0019 (churn early rule) and 0020, so the allocation ADR became
**ADR 0021**. Windows, Node 26.13.1, Docker 29.9.2.

- `pnpm format:check`: exit 0, after aligning the two index tables.
- `pnpm verify`: exit 0; `Tests 1326 passed (1326)`; architecture
  `Tests 3 passed (3)`; `Totals: 34 passed, 0 failed (34 items)`.
- `pnpm test:coverage`: exit 0; `All files` 96.85 | 93.33 | 97.72 | 96.92.
- `pnpm build`: exit 0.
- `pnpm test:integration`: exit 1, `Tests 3 failed | 413 passed | 11 skipped
(427)`. Every monthly test passed. The 3 failures are in
  `src/shared/database/order-model.integration.test.ts` (F05), which does not
  yet list the `Order` columns added by F08 finance approval; a clean
  `origin/develop` checkout fails the same 3 tests, so they are not caused by
  this change.
- Real API on a local copy of the history (ERP sync plus
  `pnpm load:history`: 7,955 legacy receivables, 15,325 order lines): 24
  months from `2025-01` to `2026-12` in about 30 ms; for 2025-03, 2026-09,
  2026-10, and 2026-12 the seller and category sums equal the month total;
  invalid months answer 400, ADMIN 403, FINANCE 200.

## Related artifacts

- [Task](../tasks/monthly-revenue.md)
- [Proposal](../../openspec/changes/f15-monthly-revenue/proposal.md)
- [Delta specification: sales-dashboard](../../openspec/changes/f15-monthly-revenue/specs/sales-dashboard/spec.md)
- [Design](../../openspec/changes/f15-monthly-revenue/design.md)
- [Tasks](../../openspec/changes/f15-monthly-revenue/tasks.md)
- [ADR 0021: revenue by category from origin order items](../adr/0021-revenue-by-category-from-origin-order-items.md)
- [ADR 0013: revenue from issued receivables](../adr/0013-revenue-from-issued-receivables.md)
- [ADR 0010: history load module](../adr/0010-history-load-module.md)

ADR evaluation: ADR 0021 was created, as Proposed. The allocation of revenue by
category is a durable data contract: the dashboard, a future report, or the
churn model could split revenue by product, and without one rule they would
match orders and round differently.

## Usage

As a manager or finance user:

```http
GET /dashboard/monthly-revenue
GET /dashboard/monthly-revenue?from=2026-01&to=2026-06
GET /dashboard/monthly-revenue/2026-10
Authorization: Bearer <session token>
```

All amounts are integer cents; the clients format them as reais (RN-13).

## Implementation notes

- Performance with the full history, on a throwaway PostgreSQL loaded on
  2026-12-09 with `pnpm sync:erp` (120 customers, 60 products, 557 ERP
  receivables) and `pnpm load:history` (7,955 spreadsheet receivables, 15,325
  legacy order lines); 10 HTTP requests per route through the real app as a
  manager:

  | Request                   | First    | Median  | Max      |
  | ------------------------- | -------- | ------- | -------- |
  | `monthly-revenue` (24 m.) | 290.8 ms | 52.6 ms | 290.8 ms |
  | `monthly-revenue/2025-06` | 59.1 ms  | 26.7 ms | 59.1 ms  |
  | `monthly-revenue/2026-10` | 26.0 ms  | 20.8 ms | 26.0 ms  |
  | `monthly-revenue/2026-12` | 20.8 ms  | 21.8 ms | 24.1 ms  |

  The route totals equal direct SQL sums with the RN-17 filter. No index or SQL
  fallback was needed. A repeat after the Refactor gave the same totals, with a
  first request of 424 ms (cold start) and medians from 26 to 61 ms.

- The first ERP sync attempt failed with HTTP 401: the ERP key in the local
  `.env` was no longer accepted. It worked after the key was replaced. Other
  environments that still hold the old key will fail the same way.
- `Order.erpOrderNumber` is unique, so at most one customer can have the portal
  order of an ERP number; the specification scenario for repeated ERP numbers
  was corrected during Red B to reflect this.
- The integration tests live in their own file with their own database,
  because the weekly tests share one database with data in October to December 2026.
- `sales-dashboard` is introduced by `f13-dashboard-indicators`, which is not
  archived yet; this change only adds requirements, so `f13-dashboard-indicators`
  must be archived first.
