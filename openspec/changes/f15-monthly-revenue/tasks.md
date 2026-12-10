## 1. SDD

- [x] 1.1 Write the task `docs/tasks/monthly-revenue.md` and resolve every pending decision (F15, US-015, RN-08, RN-17)
- [x] 1.2 Write proposal, delta spec (`sales-dashboard`), design, and tasks
- [x] 1.3 Run `pnpm exec openspec validate f15-monthly-revenue --strict`

## 2. Red A: pure rules

- [x] 2.1 Developer writes month tests (design D2):
  - `YYYY-MM` accepted; `2026-13`, `2026-00`, `2026-1`, and `10/2026` rejected;
  - Recife bounds of a month, including December to January;
  - current month at 2027-01-01 01:00 UTC is `2026-12`;
  - list of months of a range, inclusive on both ends;
  - `source` is `SPREADSHEET` for `2026-09` and `ERP` for `2026-10`.
- [x] 2.2 Developer writes allocation tests (design D5), one per spec scenario:
  - proportional split (30/70);
  - remainder on the largest item (R$ 0,10 over 2,00 / 1,00 / 1,00);
  - tie on the largest item goes to the lowest product code;
  - items of the same category are summed;
  - no items, and items adding up to zero, go to `"Sem categoria identificada"`;
  - values whose product exceeds `Number.MAX_SAFE_INTEGER`;
  - properties: shares add up to the amount and do not depend on the item order.
- [x] 2.3 Developer writes service tests with an in-memory repository:
  - monthly list: buckets by Recife month, zero months filled, ascending order, `source`, `lastSyncAt` passed through or `null`;
  - month detail: `bySeller` and `byCategory` sums equal `totalCents`, ordering and tie-breaks, zero groups left out, `sellerName` equal to `sellerCode`, empty month.
- [x] 2.4 Add stubs with the final signatures and run the narrowest command; confirm the new tests fail on assertions

## 3. Red B: routes and database

- [x] 3.1 Developer writes route tests with Supertest and a fake repository:
  - 200 for MANAGER and FINANCE; 403 for SELLER and ADMIN; 401 without a session, on both routes;
  - default range from `2025-01` to the current month;
  - 400 for a malformed month, `from` after `to`, a month before `2025-01`, a future month, and a repeated `from`;
  - response shape of both routes.
- [x] 3.2 Developer writes integration tests on PostgreSQL (Testcontainers) with receivables of both sources:
  - months on both sides of 2026-10-01; an October receivable whose spreadsheet copy was discarded counts once;
  - a spreadsheet receivable of October and an ERP receivable of September do not count;
  - issue at 23:30 Recife on the last day of a month;
  - spreadsheet receivable split over its legacy lines, with a cancelled line left out and an order with only cancelled lines;
  - ERP receivable split over its portal order items;
  - ERP order number equal to a legacy order number of the same customer, not split over the legacy lines;
  - ERP order number used by two customers: only the owner of the portal order (`Order.erpOrderNumber` is unique) is split over it, the other goes to `"Sem categoria identificada"`;
  - ERP receivable without a portal order in `"Sem categoria identificada"`;
  - current seller of the customer; `lastSyncAt` from the last successful receivables run;
  - the sum of the weeks fully inside a month does not exceed that month's total.
- [x] 3.3 Run the narrowest commands; confirm the new tests fail on assertions
- [x] 3.4 Checkpoint with the PM before Green

## 4. Green

- [x] 4.1 Implement `dashboard.month.ts`
- [x] 4.2 Implement `dashboard.allocation.ts`
- [x] 4.3 Extend `dashboard.schemas.ts` with the query, params, and response schemas, the range schema factory, and the OpenAPI registration
- [x] 4.4 Extend `dashboard.repository.ts` with the monthly list read and the month detail read, each in one `RepeatableRead` snapshot
- [x] 4.5 Extend `dashboard.service.ts` with the monthly list and the month detail
- [x] 4.6 Extend `dashboard.routes.ts` with both routes
- [x] 4.7 Run `pnpm openapi:generate` and `pnpm openapi:check`
- [x] 4.8 Run the unit, route, and integration tests of the change until green

## 5. Performance

- [x] 5.1 Load the full history in a local throwaway database (`pnpm sync:erp` and `pnpm load:history`) and time `GET /dashboard/monthly-revenue` (default range) and `GET /dashboard/monthly-revenue/:month` for a spreadsheet month, `2026-10`, and the current month
- [x] 5.2 If either takes more than 1 second, apply the fallback of design D7 and measure again — not needed: the slowest response was 290.8 ms (first, cold), so no fallback and no migration
- [x] 5.3 Record the data and the measurements for the change summary:
  - data (2026-12-09, throwaway PostgreSQL): one `pnpm sync:erp` (120 customers, 60 products, 557 receivables) and `pnpm load:history` (7,955 spreadsheet receivables from 2025-01-02 to 2026-09-30, 15,325 legacy order lines); 8,512 receivables in total; no portal order had an ERP order number;
  - 10 HTTP requests per route through the real app, as a manager (evidence in `evidence/performance.txt`):

    | Request                   | First    | Median  | Max      |
    | ------------------------- | -------- | ------- | -------- |
    | `monthly-revenue` (24 m.) | 290.8 ms | 52.6 ms | 290.8 ms |
    | `monthly-revenue/2025-06` | 59.1 ms  | 26.7 ms | 59.1 ms  |
    | `monthly-revenue/2026-10` | 26.0 ms  | 20.8 ms | 26.0 ms  |
    | `monthly-revenue/2026-12` | 20.8 ms  | 21.8 ms | 24.1 ms  |

  - the route totals equal direct SQL sums with the RN-17 filter; `bySeller` and `byCategory` add up to the month total in every detail; 2025-06 has 7 categories, and 2026-10 and 2026-12 have only `"Sem categoria identificada"`.

## 6. Refactor

- [x] 6.1 Remove duplication between the weekly and monthly code and improve names without changing behavior; keep every test green
- [x] 6.2 Checkpoint with the PM after Refactor

## 7. Consolidation

- [x] 7.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`
- [x] 7.2 Run `pnpm exec openspec validate f15-monthly-revenue --strict`
- [x] 7.3 Write `docs/changes/f15-monthly-revenue.md` from the template with the real validation output and the measurements
- [x] 7.4 Create ADR 0019 (revenue by category through the origin order items) as Proposed and update the indexes
- [ ] 7.5 Open the pull request with the task file, the change, and green CI
- [ ] 7.6 After the merge, the manager archives `f13-dashboard-indicators` first and then this change
