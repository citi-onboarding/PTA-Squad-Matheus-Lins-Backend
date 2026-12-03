## Context

See `proposal.md` for the motivation and `specs/customer-refresh/spec.md` for
the behavior.

- The customers module (`src/modules/customers`, F04) answers
  `GET /customers/:code` from the local database through a snapshot transaction
  and applies the portfolio rule from `src/shared/customer-portfolio.ts`.
- F06 built `createCustomerRefresher` in the erp-sync module. It reads the
  customer and its receivables from the ERP, stores them with the newer-data rule
  (ADR 0009), and returns `refreshed`, `not-found`, or `unavailable`. ERP
  failures after retries, the usage limit (`RateLimitedError`), and invalid
  records already map to `unavailable`. Its contract, `RefreshCustomer`, lives in
  `src/shared/customer-refresh.ts`.
- Modules must not import other modules. `src/app/order-credit-check.ts` already
  wires the refresher into the orders module from the app layer.
- `createApp` does not build an ERP client today; `server.ts` builds one for the
  scheduler from `ERP_BASE_URL` and `ERP_API_KEY` (ADR 0003).
- `Customer.syncedAt` is `@updatedAt`: every write by the sync or the refresh
  sets it. The hourly sync is incremental and only writes customers that
  changed, so for an unchanged customer `syncedAt` can be days old.
- `SyncRun` records each synchronization run per entity with its result and
  `finishedAt`.

## Goals / Non-Goals

**Goals:**

- Reuse the F06 refresher unchanged, injected from `src/app`.
- Answer 403 and 404 before any ERP call.
- One `lastUpdatedAt` rule shared by the detail and the 503.

**Non-Goals:**

- No change to the refresher, the ERP client, the sync, or its status route.
- No new table, column, or migration.

## Decisions

### D1. The route lives in the customers router, with the refresher injected

`createCustomersRouter` receives an optional `refreshCustomer: RefreshCustomer`.
`createApp` builds it with `createCustomerRefresher` (erp-sync) over an ERP
client created from the environment and `PrismaErpSyncRepository`. Like the
other repository overrides, it accepts two test overrides: `erp`, a fake ERP
client used by the integration test to run the real refresher, and
`refreshCustomer`, used by the HTTP tests that have no database.

- Alternative: a new `customer-refresh` module. Rejected: the route shares the
  path, guard, portfolio rule, error shape, and detail response with the
  customers router; a second module would duplicate them or import the first.
- Alternative: build the ERP client in `server.ts` and pass it into `createApp`.
  Rejected for now: the existing tests build the app with `createApp` alone, and
  the client constructor makes no request, so building it inside `createApp` from
  the validated environment keeps every caller unchanged.

### D2. Order of checks: session, role, code, stored customer, portfolio, ERP

The service first reads the stored customer: 404 when it is missing, 403 when
the portfolio rule denies it. Only then does it call the refresher. After
`refreshed` it re-reads the detail through the same snapshot as
`GET /customers/:code`, so both answers are built by the same code.
`not-found` from the ERP becomes 404 and `unavailable` becomes 503.

- Alternative: return the refresher's own result. Rejected: it carries only the
  status and the available limit, not the detail fields the record needs.

### D3. `lastUpdatedAt` = max(customer `syncedAt`, min(last successful customers run, last successful receivables run))

The snapshot gains one read: the `finishedAt` of the last successful run for
`customers` and for `receivables`. A successful run confirms every customer
(or receivable) as of its end, even the unchanged ones it did not write, so the
data is confirmed as of the earlier of the two. A refresh writes the customer
row, so after it `syncedAt` is the refresh time and wins. The write applies
when the ERP version is the same or newer than the stored one
(`erpUpdatedAt <=`), the normal case; when the ERP returns an older version, the
write is skipped and `syncedAt` keeps the time of the stored data, which is the
honest time for what is shown.

Two clocks are involved: `syncedAt` is stamped by the database client
(Prisma `@updatedAt`) with the real clock, while the app's injected `now()`
is used elsewhere. The refresh time therefore comes from the database write,
and the next `GET` returns the same value. Without any
successful run the customer's `syncedAt` is used. The customers repository reads
`SyncRun` directly (a table, not a module), so no module is imported.

- Alternative: `syncedAt` alone. Rejected by the task owner: it understates the
  freshness of unchanged customers and disagrees with the header time.
- Alternative: a new `refreshedAt` column. Rejected: needs a migration and
  `syncedAt` already moves on every write.

### D4. 503 carries `lastUpdatedAt` as a Problem Details extension

`HttpProblem` already supports extensions. The 503 body is
`{ type, title: "Service Unavailable", status: 503, detail, instance, requestId,
lastUpdatedAt }`, read in the same snapshot after the failed refresh. The OpenAPI
problem schema for this route adds `lastUpdatedAt`.

## Risks / Trade-offs

- [The refresh costs two ERP calls and the ERP has per-minute and per-day
  limits] → 403 and 404 are answered without ERP calls; the global API limit
  (100 requests per minute per IP) still applies; the usage-limit answer becomes
  503 instead of waiting.
- [A stored customer row written by the sync after the refresh could be older
  ERP data] → the F06 newer-data rule already prevents older ERP data from
  replacing it.
- [`lastUpdatedAt` from the sync runs is a confirmation time, not the time the
  row changed] → that is the meaning the record needs ("data as of"); documented
  in the OpenAPI description.

## Migration Plan

No migration. Deploy is a normal API release; the new field is additive.
Rollback is reverting the PR.
