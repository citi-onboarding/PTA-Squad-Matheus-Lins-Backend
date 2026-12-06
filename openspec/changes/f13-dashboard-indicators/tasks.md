## 1. SDD

- [x] 1.1 Write the task `docs/tasks/dashboard-indicators.md` and resolve every pending decision (F13, US-013, F14, US-014, RN-08, RN-17)
- [x] 1.2 Write proposal, delta spec (`sales-dashboard`), design, and tasks
- [x] 1.3 Run `pnpm exec openspec validate f13-dashboard-indicators --strict`

## 2. Red A: pure rules

- [x] 2.1 Developer writes week tests (design D2):
  - any weekday, Monday, and Sunday select the same Monday-to-Sunday week;
  - the current Recife week at an instant that is still Sunday in Recife but already Monday in UTC;
  - previous week bounds;
  - impossible (`2026-02-30`) and malformed (`30/11/2026`) dates rejected.
- [x] 2.2 Developer writes shared credit tests (design D4):
  - `daysOverdue` compares Recife civil dates and is floored at zero;
  - `overdueReceivableFilter` keeps only ERP receivables with status OVERDUE;
  - the existing `calculateCustomerCredit` tests stay unchanged.
- [x] 2.3 Developer writes service tests with an in-memory repository, one per spec scenario:
  - total, previous total, `variationCents`, `variationPercent` (25, -33.3, symmetric rounding, `null` for a zero previous week);
  - empty week;
  - `bySeller` and `byState` sums, ordering, tie-breaks, zero groups left out, `sellerName` equal to `sellerCode`;
  - `lastSyncAt` passed through or `null`;
  - overdue customers: totals, count, `maxDaysLate`, ordering and tie-breaks, empty list.
- [x] 2.4 Add stubs with the final signatures and run the narrowest command; confirm the new tests fail on assertions

## 3. Red B: routes and database

- [x] 3.1 Developer writes route tests with Supertest and a fake repository:
  - 200 for MANAGER and FINANCE; 403 for SELLER and ADMIN; 401 without a session;
  - 400 for an invalid `week` and a blank `sellerCode`;
  - response shape of both routes;
  - the request log of `?sellerCode=` records the path without the seller name.
- [x] 3.2 Developer writes integration tests on PostgreSQL (Testcontainers) with receivables of both sources:
  - weeks of 2026-11-23 and 2026-11-30, and weeks on both sides of 2026-10-01;
  - an October ERP receivable whose spreadsheet copy was discarded counts once;
  - a spreadsheet receivable from October and an ERP receivable from before October do not count;
  - issue at Sunday 23:30 Recife;
  - current seller and state of the customer;
  - `lastSyncAt` from the last successful receivables run, ignoring failed runs and other entities;
  - overdue customers with OPEN, PAID, spreadsheet OVERDUE, and BLOCKED cases, and the seller filter.
- [x] 3.3 Run the narrowest commands; confirm the new tests fail on assertions
- [ ] 3.4 Checkpoint with the PM before Green

## 4. Green

- [x] 4.1 Move the 2026-10-01 cut to `src/shared` and import it from the history load (no behavior change; history load tests stay green)
- [x] 4.2 Export `daysOverdue` and `overdueReceivableFilter` from `src/shared/customer-credit.ts` and use `daysOverdue` inside `calculateCustomerCredit`
- [x] 4.3 Implement `dashboard.week.ts`
- [x] 4.4 Implement `dashboard.schemas.ts` with query and response schemas and OpenAPI registration
- [x] 4.5 Implement `dashboard.repository.ts` (revenue `groupBy` per week, customers, overdue receivables, last receivables sync) in one `RepeatableRead` snapshot
- [x] 4.6 Implement `dashboard.service.ts`
- [x] 4.7 Implement `dashboard.routes.ts` and wire it in `createApp` with a `dashboardRepository` override; log `/dashboard` paths without the query string
- [x] 4.8 Run `pnpm openapi:generate` and `pnpm openapi:check`
- [x] 4.9 Run the unit, route, and integration tests of the change until green

## 5. Performance

- [x] 5.1 Load the full history (ERP receivables plus spreadsheet receivables) in a local throwaway database and time `GET /dashboard/weekly-revenue` and `GET /dashboard/overdue-customers`
- [x] 5.2 If the weekly revenue takes more than 1 second, add a new additive migration with `@@index([issuedAt])` on `Receivable`, run `pnpm test:container`, and measure again — not needed: the slowest response was 382 ms (first, cold), so no migration was added
- [x] 5.3 Record the measurements for the change summary:
  - data (2026-12-04): one `pnpm sync:erp` (120 customers, 60 products, 521 receivables) and `pnpm load:history` (7,955 spreadsheet receivables from 2025-01-02 to 2026-09-30; 8,476 receivables in total);
  - 10 HTTP requests per route through the real app, as a manager:

    | Request                                | First    | Median  | Max      |
    | -------------------------------------- | -------- | ------- | -------- |
    | `weekly-revenue` (current week)        | 381.7 ms | 25.2 ms | 381.7 ms |
    | `weekly-revenue?week=2026-11-30`       | 18.0 ms  | 16.8 ms | 18.6 ms  |
    | `weekly-revenue?week=2026-09-28` (cut) | 22.4 ms  | 22.4 ms | 24.3 ms  |
    | `weekly-revenue?week=2025-06-02`       | 20.2 ms  | 18.8 ms | 20.6 ms  |
    | `overdue-customers`                    | 18.0 ms  | 9.7 ms  | 18.0 ms  |

## 6. Refactor

- [x] 6.1 Remove duplication and improve names without changing behavior; keep every test green
- [ ] 6.2 Checkpoint with the PM after Refactor

## 7. Consolidation

- [x] 7.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`
- [x] 7.2 Run `pnpm exec openspec validate f13-dashboard-indicators --strict`
- [x] 7.3 Write `docs/changes/f13-dashboard-indicators.md` from the template with the real validation output and the measurements
- [x] 7.4 Evaluate an ADR for the revenue definition (issued receivables, source by date) and update the indexes
- [ ] 7.5 Open the pull request with the task file, the change, and green CI
- [ ] 7.6 After the merge, the manager archives the change
