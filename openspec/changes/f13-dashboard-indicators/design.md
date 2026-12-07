## Context

See proposal.md for the motivation and `specs/sales-dashboard/spec.md` for the contract. Current state that shapes the approach:

- `Receivable` holds both sources (`source = ERP | SPREADSHEET`), with `issuedAt` stored as the Recife-midnight instant of the issue date, `number` unique, and only an index on `customerCode`. The history load discards a spreadsheet row whose number the ERP has (`erp_wins`) and leaves spreadsheet rows issued from 2026-10-01 pending, so they are never stored (ADR 0010).
- `src/shared/customer-credit.ts` defines `creditReceivableFilter` (ERP, OPEN or OVERDUE) and the Recife civil-day arithmetic for days overdue, but the civil-day helper is private and the days are computed only inside `calculateCustomerCredit` (ADR 0008).
- `Customer.sellerCode` is the seller's name: the ERP identifies a customer's seller by name, and `seed-initial-users.ts` creates each seller user with that value as its name.
- The last synchronization instant lives in `SyncRun` (`type = ERP_SYNC`, `entity`, `result`, `finishedAt`); the only reader is the `erp-sync` module, which this module cannot import.
- Routes follow the customers module: `requireAuth` plus `requireRole`, Zod parsing of the query, a response validated by its schema before sending, and schemas registered in `openApiRegistry`. The request log records `request.url`, query string included.

## Goals / Non-Goals

**Goals:**

- One read-only `dashboard` module that answers both routes from the local database, without calling the ERP.
- Reuse the shared overdue rule and Recife day arithmetic instead of copying them.
- Keep the weekly revenue under 3 seconds with the full history, measured before any index is added.

**Non-Goals:**

- A generic reporting or period engine; F15 (monthly evolution) will extend the module when it is specified.
- Caching, materialized views, or precomputed weekly totals.
- Changing the request log of other routes.

## Decisions

### D1. Module layout and injection

`src/modules/dashboard/` with `dashboard.schemas.ts` (Zod query and response schemas, OpenAPI registration), `dashboard.week.ts` (pure week arithmetic), `dashboard.service.ts` (orchestration and aggregation), `dashboard.repository.ts` (`DashboardRepository` interface and its Prisma implementation), and `dashboard.routes.ts`. `createApp` builds the Prisma repository, accepts a `dashboardRepository` override for tests like the other modules, and passes the shared clock. The router uses `requireAuth` and `requireRole("MANAGER", "FINANCE")`.

_Alternative:_ put the routes in the customers module, which already reads receivables. Rejected: the dashboard is a different capability with different roles, and its growth (F15) should not touch customer consultation.

### D2. Week arithmetic in Recife civil dates

`week` is parsed as a calendar date (regex plus a round-trip check, so `2026-02-30` fails with 400). Without it, the current Recife civil date comes from the clock. The Monday is found from the civil date's weekday, and the bounds are `[monday 00:00 Recife, next monday 00:00 Recife)`, with the previous week `[monday − 7 days, monday)`. The Recife midnight instant is built with the fixed UTC−3 offset, the same convention the ERP mapper and the history load use for `issuedAt` (each keeps its own private `recifeMidnight`; this module does the same in `dashboard.week.ts`). Comparisons are half-open, so a receivable at Sunday 23:30 Recife belongs to its week and nothing is counted twice.

_Alternative:_ compute in UTC. Rejected: a receivable stored at Monday 02:30 UTC (Sunday in Recife) would land in the wrong week.

_Alternative:_ a date library. Rejected: no new dependency; `Intl` and fixed Recife midnight are already the project's approach.

### D3. Revenue query: group by customer, aggregate in the service

For each of the two weeks, the repository runs one `receivable.groupBy({ by: ["customerCode"], _sum: { amountCents } })` with the revenue filter for the week, then reads `code`, `sellerCode`, and `state` of the customers involved (about 120 at most). The service sums the total and builds `bySeller` and `byState`. Both reads run in one `RepeatableRead` transaction, like the customer snapshot, so the totals of the two weeks and the breakdown come from the same data.

The revenue filter is a function of the week bounds, kept in the module:

```
OR: [
  { source: ERP,         issuedAt: { gte: max(start, 2026-10-01), lt: end } },
  { source: SPREADSHEET, issuedAt: { gte: start, lt: min(end, 2026-10-01) } },
]
```

The cut date is the Recife midnight of 2026-10-01. Today it is a private `ERP_ONLY_FROM` constant of `history-load.receivables.ts`; it moves to `src/shared` (for example `src/shared/erp-history-start.ts`) and both the history load and the dashboard import it, so they cannot disagree. The history load keeps its behavior and tests. Each number counts once because `Receivable.number` is unique, so no `DISTINCT` is needed.

_Alternative:_ one raw SQL query joining `Customer` and grouping by seller and state. Rejected for now: it loses Prisma's typing and the grouped rows are few; it stays the fallback if the measurement (D8) asks for it.

_Alternative:_ sum both sources without the date cut. Rejected: it gives the same number today only because of how the load behaves; RN-17 states the cut explicitly, and the filter makes the rule visible and testable.

### D4. Overdue customers from the shared overdue rule

`src/shared/customer-credit.ts` gains `overdueReceivableFilter` (`creditReceivableFilter` narrowed to `status: OVERDUE`) and an exported `daysOverdue(dueAt, now)`; `calculateCustomerCredit` uses the same function, so its behavior and tests stay unchanged. The repository reads the overdue receivables (`customerCode`, `amountCents`, `dueAt`) joined to their customer (`code`, `legalName`, `sellerCode`), filtered by `customer.sellerCode` when given. The service groups by customer, sums `overdueCents`, counts `overdueCount`, takes the largest `daysOverdue` as `maxDaysLate`, and sorts by `maxDaysLate` desc, `overdueCents` desc, `code` asc.

_Alternative:_ reuse `calculateCustomerCredit` per customer. Rejected: it needs the credit limit and the open receivables, which this list does not show, and it would read more rows than needed.

### D5. `lastSyncAt` read by the module's own repository

The repository reads the newest `SyncRun` with `type = ERP_SYNC`, `entity = "receivables"`, and `result = SUCCESS`, ordered by `finishedAt`, and returns its `finishedAt` or `null`. This repeats a small query of `erp-sync`, which is the price of module isolation.

_Alternative:_ move the sync status reader to `src/shared`. Rejected: it is a refactor of another feature with no benefit to this change.

### D6. `sellerName` repeats `sellerCode`

Both fields are returned with the same value, because the ERP seller code is already the seller's name. The contract keeps both so the screens (#23, #27) do not depend on this ERP detail; if a seller register with separate names appears later, only the source of `sellerName` changes. `User` is not read.

_Alternative:_ `User.name` by seller code. Rejected: it adds a join for the same value, and `User.sellerCode` is not unique.

_Alternative:_ drop `sellerName`. Rejected: the task contract lists it and the screens already expect it.

### D7. Validation, errors, and logs

- Query schemas: `week` optional `YYYY-MM-DD` with the calendar check; `sellerCode` optional, trimmed, at least one character. A Zod failure becomes 400 Problem Details through the existing handler.
- Response schemas: every amount an integer, `variationPercent` a number or `null`, `lastSyncAt` an ISO string or `null`; the router validates each response before sending, as the customers module does.
- `variationPercent` rounds half away from zero to one decimal place, so `-33.35` and `33.35` round symmetrically.
- The request log serializer records the path without the query string for `/dashboard` routes, so the seller name in `sellerCode` never reaches the logs. The service logs nothing per customer.
- `openapi.json` is regenerated with `pnpm openapi:generate` and checked by `pnpm openapi:check`.

### D8. Measure before indexing

The weekly query filters on `issuedAt` and `source` without an index. The integration environment is loaded with the full history (ERP receivables plus the spreadsheet receivables) and the route is timed. If the weekly revenue takes more than 1 second (a third of the budget), an additive migration adds `@@index([issuedAt])` to `Receivable` and the measurement is repeated. The numbers go into the change summary. Without the need, no migration is created.

## Risks / Trade-offs

- [Fixed UTC−3 for Recife] → Brazil has had no daylight saving time since 2019, and the ERP mapper and history load already store `issuedAt` this way; a future change would need to touch the three places that build Recife midnight. Unifying them is out of scope.
- [Current portfolio rewrites history] → a receivable counts for the customer's current seller and state even when issued under another one. This is the rule of the task, to be confirmed with DistriLux on 2026-12-07; a different answer changes the specification.
- [Stored status lags the calendar] → an OPEN receivable past its due date is not listed until the ERP sync marks it OVERDUE. This is the same accepted trade-off as the credit (ADR 0008), and `GET /sync/status` shows how fresh the data is.
- [Query plan on a large table] → mitigated by the measurement in D8 and the indexed fallback; the volume is small (about 120 customers and their receivables).
- [Two definitions of the ERP start date] → mitigated by moving the 2026-10-01 cut to `src/shared` and importing it from the history load and the dashboard.

## Migration Plan

No migration is expected. If D8 requires the index, it ships as a new additive migration, safe for deployed environments, and rollback is a later migration dropping the index. The routes are new, so no client breaks; deploying without the screens is harmless.

## Open Questions

- The Monday-to-Sunday week and the attribution to the current portfolio will be confirmed with DistriLux on 2026-12-07. The design does not change if they hold.
