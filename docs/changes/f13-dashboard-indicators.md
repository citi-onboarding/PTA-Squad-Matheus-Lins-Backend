---
change_id: f13-dashboard-indicators
date: 2026-12-04
status: in-progress
owners: [Flávio Norberto Marques de Santana]
tags: [F13, US-013, F14, US-014, RN-01, RN-08, RN-13, RN-17, dashboard]
related_adrs: [ADR-0013, ADR-0008, ADR-0010]
openspec_change: openspec/changes/f13-dashboard-indicators/
---

# Dashboard indicators API: weekly revenue and overdue customers

## Objective

Give the sales dashboard (#23) and the manager app (#27) the weekly numbers
without manual work: the revenue of the week by seller and by state against the
previous week (F13, US-013), and the customers with overdue receivables (F14,
US-014).

## Change made

- New `dashboard` module with `GET /dashboard/weekly-revenue?week=YYYY-MM-DD`
  and `GET /dashboard/overdue-customers?sellerCode=`, for MANAGER and FINANCE
  only. It imports no other module; `createApp` wires it with an injectable
  repository.
- Revenue is the sum of the receivables issued in a Monday-to-Sunday week in
  `America/Recife`, whatever their payment status: ERP receivables from
  2026-10-01, spreadsheet receivables before (RN-17). The repository groups by
  customer for each week inside one `RepeatableRead` transaction and joins the
  customer's current seller and state; the service builds the totals, the
  variation, and the breakdowns.
- The 2026-10-01 cut moved from a private constant of the history load to
  `src/shared/erp-history-start.ts`; the history load and the dashboard import
  it. The history load behaves as before.
- `src/shared/customer-credit.ts` now exports `overdueReceivableFilter` (ERP and
  OVERDUE) and `daysOverdue`; `calculateCustomerCredit` uses the same function,
  so credit and the dashboard share one overdue rule (ADR 0008).
- The request log records `/dashboard` paths without their query string, so
  the seller name in `sellerCode` never reaches the logs.
- `openapi.json` was regenerated from the new Zod schemas.
- No migration: the measured response time did not need the index on
  `Receivable.issuedAt` (see Implementation notes).

## Resulting behavior

- A manager or finance user gets the week that contains any given day, or the
  current Recife week without `week`, with `weekStart` (Monday) and `weekEnd`
  (Sunday).
- `totalCents`, `previousTotalCents`, and `variationCents` are integer cents;
  `variationPercent` has one decimal place, rounds half away from zero, and is
  `null` when the previous week had no revenue.
- A receivable issued on Sunday 23:30 in Recife counts in that Sunday's week.
- A spreadsheet receivable issued from 2026-10-01 or an ERP receivable issued
  before it never counts; each receivable number counts once.
- `bySeller` and `byState` use the customer's current seller and state, add up
  to the total, leave out zero groups, and are ordered by total descending,
  then by code or state. `sellerName` repeats `sellerCode`, because the ERP
  identifies a seller by name.
- `lastSyncAt` is the end of the last successful ERP receivables
  synchronization, or `null`.
- The overdue list has one entry per customer with overdue ERP receivables,
  blocked and inactive customers included, with `overdueCents`,
  `overdueCount`, and `maxDaysLate`; it is ordered by days late, then amount,
  then code. Spreadsheet receivables are never overdue.
- `sellerCode` filters one portfolio by exact match; an unknown seller returns
  an empty list.
- An impossible or malformed `week`, a blank `sellerCode`, or a repeated
  parameter answers 400; a request without a session answers 401; SELLER and
  ADMIN answer 403. A read failure answers 500 without internal details.

## Impact

- **API:** two new read-only routes and their OpenAPI contract. Existing routes
  and responses are unchanged.
- **Database:** no schema change and no migration.
- **Shared code:** the overdue rule and the ERP history start are now exported
  from `src/shared`. `calculateCustomerCredit` and the history load keep their
  results; their existing tests pass unchanged.
- **Logs:** dashboard requests are logged by path only.
- **Clients:** unblocks the dashboard screen (#23) and the manager app (#27).
- **Risk:** the week and the current-portfolio attribution are to be confirmed
  with DistriLux on 2026-12-07; a different answer becomes a specification
  update. The overdue list follows the stored status, which can lag the
  calendar until the next ERP sync (ADR 0008).

## Validations executed

Run on 2026-12-04 on branch `feat/f13-dashboard-indicators`, uncommitted
against `main`.

- `pnpm format:check`: `All matched files use Prettier code style!`
- `pnpm verify` (exit 0):
  - typecheck and lint passed;
  - unit tests: `Test Files 37 passed (37)`, `Tests 667 passed (667)`;
  - architecture tests: `Test Files 1 passed (1)`, `Tests 3 passed (3)`;
  - `openspec validate --all --strict`: `Totals: 15 passed, 0 failed (15 items)`,
    including `change/f13-dashboard-indicators`;
  - `openapi:check` and `skills:check` passed.
- `pnpm test:coverage`: `Tests 667 passed (667)`; shared code at 97.59%
  statements, 97.08% branches, 98.36% functions, and 97.44% lines.
  `customer-credit.ts` and `erp-history-start.ts` are fully covered.
- `pnpm build` (exit 0).
- `pnpm test:integration`: `Test Files 14 passed (14)`,
  `Tests 205 passed (205)` in 266 s, including the 8 new dashboard repository
  tests on PostgreSQL with receivables of both sources. The 11 live-ERP client
  tests also ran, because `.env` held an ERP key.
- `pnpm test:container`: not run; no migration, Dockerfile, health check, or
  delivery change.
- TDD evidence: Red A failed 41 new tests (`Not implemented.` stubs and one
  assertion) with the 11 existing credit tests green; Red B failed 31 route
  tests (404) and 8 integration tests (`Not implemented.`); Green and Refactor
  passed all of them.

## Related artifacts

- [Task](../tasks/dashboard-indicators.md)
- [Proposal](../../openspec/changes/f13-dashboard-indicators/proposal.md)
- [Specification](../../openspec/changes/f13-dashboard-indicators/specs/sales-dashboard/spec.md)
- [Design](../../openspec/changes/f13-dashboard-indicators/design.md)
- [Tasks](../../openspec/changes/f13-dashboard-indicators/tasks.md)
- [ADR 0013, Proposed](../adr/0013-revenue-from-issued-receivables.md), revenue definition
- [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md), reused overdue rule
- [ADR 0010](../adr/0010-history-load-module.md), history load and the 2026-10-01 cut

## Usage

Call the routes with a MANAGER or FINANCE session:

- `GET /dashboard/weekly-revenue` for the current week, or
  `GET /dashboard/weekly-revenue?week=2026-11-30` for any day of another week;
- `GET /dashboard/overdue-customers`, optionally with `?sellerCode=<seller>`.

Amounts are integer cents; the clients format them as reais (RN-13).

## Implementation notes

- **Response time (task 5):** a throwaway database was filled with one
  `pnpm sync:erp` (120 customers, 60 products, 521 receivables) and
  `pnpm load:history` (7,955 spreadsheet receivables from 2025-01-02 to
  2026-09-30; 8,476 receivables in total). Ten requests per route through the
  real app as a manager:

  | Request                                | First    | Median  | Max      |
  | -------------------------------------- | -------- | ------- | -------- |
  | `weekly-revenue` (current week)        | 381.7 ms | 25.2 ms | 381.7 ms |
  | `weekly-revenue?week=2026-11-30`       | 18.0 ms  | 16.8 ms | 18.6 ms  |
  | `weekly-revenue?week=2026-09-28` (cut) | 22.4 ms  | 22.4 ms | 24.3 ms  |
  | `weekly-revenue?week=2025-06-02`       | 20.2 ms  | 18.8 ms | 20.6 ms  |
  | `overdue-customers`                    | 18.0 ms  | 9.7 ms  | 18.0 ms  |

  The slowest response, the first and cold one, is far below the 1 s threshold
  of the design and the 3 s requirement, so no index was added.

- Recife midnight uses the fixed UTC−3 offset, like the ERP mapper and the
  history load. Each keeps its own helper; unifying them was out of scope.
- `User.sellerCode` is not unique. The dashboard does not read users, so this
  does not affect it; whether a portfolio can have more than one user is a
  separate question for the manager, recorded in the task.
- **ADR evaluation:** the revenue definition establishes a durable data
  contract shared by F13, F15, and the churn variables, chosen among real
  alternatives (no date cut, orders, due or payment date, private cut date).
  It is recorded in
  [ADR 0013](../adr/0013-revenue-from-issued-receivables.md), proposed for the
  manager's acceptance. The other decisions reached no trigger: the overdue
  rule reuses ADR 0008, logging the path without the query repeats the
  existing `/customers` pattern, `sellerName` repeating `sellerCode` follows
  the ERP data, and the index was not needed.
