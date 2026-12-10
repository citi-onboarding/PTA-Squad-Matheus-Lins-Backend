## Context

The `dashboard` module (F13, change `f13-dashboard-indicators`) already serves the weekly revenue with a revenue filter that applies RN-17 (ERP from `ERP_HISTORY_START`, spreadsheets before it), reads `lastSyncAt` from `SyncRun`, and is wired in `createApp` with a `dashboardRepository` override and the shared clock. The request log already drops the query string of `/dashboard` paths. See proposal.md for the motivation.

The data needed for the category detail already exists, without foreign keys between the receivable and its order:

- `Receivable.legacyOrderNumber` (spreadsheet receivables) matches `LegacyOrderLine.orderNumber`; a legacy line has `customerCode`, `productCode`, `totalCents`, and `status` (`INVOICED` or `CANCELLED`), unique by `(orderNumber, productCode)`.
- `Receivable.erpOrderNumber` (ERP receivables) matches `Order.erpOrderNumber` (unique) of a portal order, whose `OrderItem` rows have `productCode` and `subtotalCents`, unique by `(orderId, productCode)`.
- `Product.category` is the ERP category, refreshed by the sync.

Two facts from F26 (`docs/changes/f26-churn-features.md`) shape the matching: October ERP order numbers coincide with April legacy order numbers, and the same ERP order number belongs to two customers in 16 of 265 cases. `Order.erpOrderNumber` is unique, so at most one of those customers can have the portal order of a number. In the 2026-12-01 data no portal order had an ERP number.

The full history is about 8,500 receivables (7,955 from the spreadsheets, the rest from the ERP).

## Goals / Non-Goals

**Goals:**

- Reuse the weekly revenue rule for months without copying it, so week and month totals cannot disagree.
- Keep the allocation a pure, exhaustively unit-tested function, independent of Prisma and HTTP.
- Read the list and the detail each from one consistent snapshot.

**Non-Goals:**

- A generic period engine for weeks and months; the two endpoints share the filter, not a framework.
- Precomputing or storing monthly totals or allocations.
- Changing how the weekly revenue is calculated or its response.

## Decisions

### D1. Files inside the `dashboard` module

- `dashboard.month.ts`: pure month arithmetic (parse `YYYY-MM`, Recife bounds, current month, list of months, `source` of a month), next to `dashboard.week.ts`.
- `dashboard.allocation.ts`: the pure allocation function.
- `dashboard.repository.ts`, `dashboard.service.ts`, `dashboard.schemas.ts`, `dashboard.routes.ts`: extended with the new reads, use cases, schemas, and routes.

No new module, no import of another module, and no change to `src/shared`. The first month of the history (`2025-01`) is a constant of `dashboard.month.ts`, because only the dashboard needs it.

_Alternative:_ a separate `revenue` module. Rejected: same roles, same router, same revenue filter; a new module would have to copy the filter or move it to `src/shared` for one consumer.

### D2. Month arithmetic in Recife civil dates

A month string is accepted only when it matches `^\d{4}-(0[1-9]|1[0-2])$`. Its bounds are `[first day 00:00 Recife, first day of the next month 00:00 Recife)`, built with the fixed UTC−3 offset, the same convention as `dashboard.week.ts` and the ERP mapper. The current month is the Recife civil month of the clock instant. `source` is `ERP` when the month start is on or after `ERP_HISTORY_START` and `SPREADSHEET` otherwise; since the cut is the first day of a month, every month has exactly one source.

Range rules are applied in the route schema with the clock: `from` defaults to `2025-01`, `to` to the current month, and `from > to`, a month before `2025-01`, or a month after the current one fail with 400. The schema is built per request from `now()` (a schema factory), so the Zod error still flows through the existing Problem Details handler and the OpenAPI registration uses the static shape.

_Alternative:_ validate the range in the service and throw an `HttpProblem`. Rejected: it splits input validation between two layers; the schema is where the other 400s come from.

### D3. Monthly list: read the issue instants and bucket them in the service

The repository reads, in one `RepeatableRead` transaction, the `issuedAt` and `amountCents` of the receivables that match the revenue filter for the whole range `[from start, to end)`, plus `lastSyncAt`. The service buckets them by Recife month and fills every month of the range, including zeros. The existing `revenueFilter(range)` is reused unchanged: for a range that crosses 2026-10-01 it already keeps each source on its side of the cut.

The full default range is about 8,500 rows of two columns, well within the budget.

_Alternative:_ raw SQL with `date_trunc('month', "issuedAt" AT TIME ZONE 'America/Recife')` and `GROUP BY`. Rejected for now: it loses Prisma's typing and moves the Recife rule into SQL; it stays the fallback if the measurement (D7) asks for it.

_Alternative:_ one `groupBy` per month. Rejected: 24 sequential queries in one transaction for the same rows.

### D4. Month detail: one snapshot with receivables, origin items, and customers

In one `RepeatableRead` transaction the repository reads:

1. the receivables of the month with the revenue filter: `customerCode`, `amountCents`, `source`, `legacyOrderNumber`, `erpOrderNumber`, and the customer's current `sellerCode`;
2. the `INVOICED` legacy lines whose `(orderNumber, customerCode)` pair belongs to a spreadsheet receivable of step 1, with `productCode`, `totalCents`, and `product.category`;
3. the portal orders whose `erpOrderNumber` belongs to an ERP receivable of step 1, with `customerCode` and their items (`productCode`, `subtotalCents`, `product.category`).

Steps 2 and 3 filter by the order numbers with `in` and by the customers; the exact pair is matched in memory, so a legacy number of another customer or a portal order of another customer is never used. Spreadsheet receivables look only at legacy lines and ERP receivables only at portal orders, which avoids the October/April number collision.

The repository returns, per receivable, `{amountCents, sellerCode, items: [{productCode, category, valueCents}]}`; the service allocates each receivable (D5), sums `byCategory` and `bySeller`, and orders them with the same helper and tie-break as the weekly revenue. `sellerName` repeats `sellerCode`, as in F13.

_Alternative:_ a Prisma relation between `Receivable` and the orders. Rejected: it needs a migration for a join that is not a real foreign key (ERP numbers repeat across customers, legacy numbers are not unique alone), and the matching rule would hide in the schema.

### D5. Allocation as a pure function in `BigInt`

`allocateReceivable(amountCents, items)` returns `[{category, cents}]`:

- without items, or when the item values add up to zero, the whole amount goes to `"Sem categoria identificada"`;
- otherwise each item gets `floor(amount × value ÷ total)`, computed in `BigInt` because `amount × value` can exceed `Number.MAX_SAFE_INTEGER` for large orders;
- the remainder (`amount − Σ shares`) goes to the item with the largest value, ties broken by the lowest product code (code-point order, independent of the locale);
- shares of items in the same category are summed.

The function is pure and covered by unit tests for the spec scenarios plus properties: the shares always add up to the amount, no share is negative for a non-negative amount, and the result does not depend on the item order.

_Alternative:_ largest remainder method (Hamilton). Rejected: the card and the task fix the remainder on the largest item, which is simpler to explain to the manager; the difference is at most a few cents per receivable.

_Alternative:_ allocate by quantity instead of value. Rejected: categories with cheap items in bulk would receive revenue they did not bring.

### D6. Schemas, errors, and logs

- `monthlyRevenueQuerySchema` (`from`, `to`) and `monthParamsSchema` (`month`) validate the `YYYY-MM` shape and, through the factory of D2, the range rules. A repeated query parameter arrives as an array and fails the string schema.
- Response schemas `MonthlyRevenue` and `MonthRevenueDetail` are registered in OpenAPI; the router validates each response before sending, as the weekly route does. `source` is an enum `SPREADSHEET | ERP`; every amount is an integer.
- The existing 403 and 401 come from `requireAuth` and `requireRole("MANAGER", "FINANCE")`, already applied to the whole router.
- The request log already records `/dashboard` paths without the query string; the month in the path is not personal data. The service logs nothing per customer.
- `openapi.json` is regenerated with `pnpm openapi:generate` and checked by `pnpm openapi:check`.

### D7. Measure before optimizing

With the full history loaded (one `pnpm sync:erp` and `pnpm load:history` in a throwaway database, as in F13), both routes are timed through the real app. If either takes more than 1 second (a third of the budget), the list moves to the SQL fallback of D3 or an additive migration adds an index on `Receivable.issuedAt`, and the measurement is repeated. The numbers go into the change summary. Without the need, no migration is created.

### D8. ADR 0019 for revenue by category

The rule "revenue by category = allocation of each receivable over the items of its origin order, by value, remainder on the largest item, never crossing sources" will be reused by any later report or model that splits revenue by product. It is recorded as ADR 0019 at closing, created as Proposed, next to ADR 0013.

## Risks / Trade-offs

- [Almost all ERP revenue falls under `"Sem categoria identificada"`] → Accepted by the card; the limitation is stated in the proposal, the change summary, and ADR 0019, and the screen shows the category like any other.
- [`Product.category` is the current category, not the one at sale time] → Same choice as the current seller (ADR 0013); the portal keeps no category history. Recorded in ADR 0019.
- [A legacy order total may differ from the sum of its receivables] → The allocation uses only the proportions of the items, so the category totals still add up to the receivables, which are the revenue.
- [Large `in` lists of order numbers in the detail] → A month has a few hundred receivables at most; measured in D7.
- [The monthly list and the weekly revenue could drift] → Both use the same `revenueFilter`; an integration test checks that the sum of the weeks fully inside a month never exceeds the month.
- [`f13-dashboard-indicators` is not archived] → This delta only adds requirements; the archive order is f13 first, then this change, noted in the proposal and in the change summary.

## Migration Plan

No schema change is planned. Deploy is the usual image release; rollback is the previous image, since both routes are new and read-only. If D7 requires an index, it ships as a new additive migration, validated with `pnpm test:container`.
