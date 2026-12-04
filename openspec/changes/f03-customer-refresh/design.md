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
  changed, so for an unchanged customer `syncedAt` can be days old. The customer
  sync also sets it without touching the receivables, so `syncedAt` alone says
  nothing about the receivables.
- `SyncRun` records each synchronization run per entity with its result,
  `itemsRead`, `itemsRejected`, and `finishedAt`. A run is `SUCCESS` when at
  most 10% of its records were rejected, so a successful run may still have
  skipped records.

## Goals / Non-Goals

**Goals:**

- Reuse the F06 refresher, injected from `src/app`; its only change is to
  record the confirmation of a refresh that stored the customer (D5).
- Answer 403 and 404 before any ERP call.
- One `lastUpdatedAt` rule shared by the detail and the 503.

**Non-Goals:**

- No change to the ERP client, the sync, or its status route.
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
`not-found` from the ERP becomes 404 and `unavailable` becomes 503. After
`unavailable` it also re-reads the detail (D4); if that read is no longer
`found` (the customer left the portfolio or is gone meanwhile), its 403 or 404
is answered instead.

- Alternative: return the refresher's own result. Rejected: it carries only the
  status and the available limit, not the detail fields the record needs.

### D3. `lastUpdatedAt` = max(last refresh confirmation, min(last clean customers run, last clean receivables run))

`lastUpdatedAt` is the time both the customer and its receivables were last
confirmed with the ERP. The snapshot reads three times:

- the last refresh confirmation of this customer (D5);
- the `finishedAt` of the last clean `customers` run and of the last clean
  `receivables` run, where clean means `ERP_SYNC`, `SUCCESS`, and
  `itemsRejected = 0`. A clean run confirms every row of its entity as of its
  end, even the unchanged rows it did not write, so both entities are confirmed
  as of the earlier of the two. A run that rejected records is skipped, and the
  previous clean run counts.

The answer is the latest of the refresh confirmation and that earlier run time.
Only when neither exists does it fall back to the customer's `syncedAt`.

`syncedAt` is no longer a source otherwise: the customer sync moves it without
confirming the receivables, so a customer-only sync made the receivables look
newer than they were. The customers repository reads `SyncRun` directly (a
table, not a module), so no module is imported.

- Alternative: max(`syncedAt`, min(runs)), the first version. Rejected after
  review: a customer-only sync advanced `syncedAt` while the receivables stayed
  stale, and a `SUCCESS` run with rejected records confirmed data it skipped.
- Alternative: min(`syncedAt`, receivables' `syncedAt`). Rejected: a receivable
  the ERP added is not stored yet, so no stored time can tell it is missing.

### D4. 503 carries `lastUpdatedAt` as a Problem Details extension

`HttpProblem` already supports extensions. The 503 body is
`{ type, title: "Service Unavailable", status: 503, detail, instance, requestId,
lastUpdatedAt }`. `lastUpdatedAt` comes from a new detail read after the failed
refresh, with the D3 rule, so it equals what `GET /customers/:code` answers at
that moment, even when a sync finished while the refresh waited for the ERP. The
route builds the extension with the OpenAPI schema of this answer
(`CustomerRefreshUnavailable`, `lastUpdatedAt` only) and parses it before
sending, as the 200 answer is parsed with the detail schema; a value that does
not match becomes a logged 500.

### D5. A refresh records its confirmation as a sync run of that customer

When the refresh stores the customer and its receivables, the same transaction
inserts a `SyncRun` with `type: ERP_SYNC`, `entity: customer-refresh:<code>`,
`result: SUCCESS`, `itemsRead` (customer plus receivables), `itemsRejected: 0`,
and `startedAt` = `finishedAt` = the refresher's injected `now()`. The entity
name is built by one function in `src/shared/customer-refresh.ts`, which both the
erp-sync writer and the customers reader import.

The row is written only when the customer write applied (the ERP version is the
same or newer than the stored one, `erpUpdatedAt <=`). When the ERP returns an
older version, the stored customer is kept and nothing is confirmed, so
`lastUpdatedAt` keeps its previous value. A refresh that reads untrusted data
returns `unavailable` before writing, so it records nothing either.

The confirmation uses the app clock (`now()`) instead of Prisma's `@updatedAt`,
so tests are deterministic and the refresh time no longer depends on the
database client's clock.

The sync status route, its running-run check, and the stale-run cleanup filter
by the entities `customers`, `products`, and `receivables` or by
`result: RUNNING`, so a `SUCCESS` row of a `customer-refresh:<code>` entity
changes none of them. Every refresh, including the one the credit guard runs
before an order (F06), confirms the customer, which is true of both.

- Alternative: a `Customer.refreshedAt` column. Rejected: needs a migration for
  a value the run log already models (an ERP read with its end time).
- Alternative: keep using `syncedAt`. Rejected (D3): the customer sync moves it.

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
- [The incremental sync moves its cursor past a rejected record, so a later
  clean run does not re-read it] → the record is read again when it changes in
  the ERP or when the customer is refreshed; the clean-run rule confirms what
  the runs read, not a record the sync skipped earlier.
- [Before the first clean run of both entities and the first refresh,
  `lastUpdatedAt` falls back to `syncedAt`, which the customer sync moves] →
  this happens only before the initial load completes; any refresh replaces it.
- [One `SyncRun` row per refresh and per order credit check] → about 120
  customers and a few refreshes per order; no index is needed at this volume.

## Migration Plan

No migration. Deploy is a normal API release; the new field is additive.
Rollback is reverting the PR.
