---
change_id: f03-customer-refresh
date: 2026-12-02
status: in-progress
owners: [thiagoac07]
tags: [f03, us-003, rn-01, rn-08, rn-15, customers, credit, erp]
related_adrs: []
openspec_change: openspec/changes/f03-customer-refresh/
---

# Refresh a customer from the ERP on demand

## Objective

Let sellers, managers, and finance confirm a customer's data and available limit
against the ERP at that moment, before closing an order, instead of waiting for
the hourly synchronization, and always show when the customer data was last
confirmed with the ERP (F03, US-003, RN-01, RN-08, RN-15).

## Change made

- **New route** `POST /customers/:code/refresh` in the customers module:
  - It reuses the F06 refresher (`createCustomerRefresher`) and the existing ERP
    client.
  - `createApp` builds the refresher and injects it into `CustomerService`, so
    the customers module does not import the erp-sync module (same pattern as
    `src/app/order-credit-check.ts`).
  - The service reads the stored detail first. A code that is not stored and a
    customer of another portfolio are answered before the ERP is called. After a
    successful refresh, the service reads the detail again with the same code as
    `GET /customers/:code`.
- **New field** `lastUpdatedAt` on the customer detail of `GET /customers/:code`
  and of the refresh: when the customer and its receivables were last confirmed
  with the ERP. It is the later of:
  - the last refresh of this customer that stored it with its receivables;
  - the earlier of the last clean `ERP_SYNC` runs for `customers` and for
    `receivables`. Clean means `SUCCESS` with `itemsRejected = 0`.

  Only when neither exists is it the customer's `syncedAt`.

- **Refresh confirmation:** when the refresh stores the customer, the same
  transaction records a `SyncRun` (`ERP_SYNC`, `SUCCESS`, entity
  `customer-refresh:<code>`) at the refresher's `now()`. The entity name comes
  from `customerRefreshRunEntity` in `src/shared/customer-refresh.ts`. An older
  ERP customer version is not stored and records nothing.
- **503 Problem Details** with a `lastUpdatedAt` extension, and the OpenAPI
  schema `CustomerRefreshUnavailable`. The time comes from a detail read made
  after the failed ERP call. The extension is parsed with that schema before it
  is sent.
- **`createApp` test overrides:** `erp` (a fake ERP client, used by the
  integration test to run the real refresher) and `refreshCustomer` (used by the
  HTTP tests without a database).
- **Route refactor:** the detail response building moved to one
  `detailResponse` function, used by both routes.

## Resulting behavior

- **Successful refresh:** the API reads the customer record and receivables from
  the ERP, stores them, and answers 200 with the recalculated detail.
  `lastUpdatedAt` is the refresh time, and the next `GET` returns the same
  amounts and time.
- **New data from the ERP:** a new receivable lowers the available limit, and a
  status change (for example BLOCKED) appears in the answer.
- **Who may refresh:** MANAGER and FINANCE may refresh any portfolio.
- **ERP moves the customer to another seller:** the new assignment is stored,
  and the seller who asked gets 403 without customer fields (RN-08).
- **403 without calling the ERP:** a SELLER refreshing another portfolio's
  customer, ADMIN, and a SELLER without a seller code.
- **404:** a code that is not stored (the ERP is not called), and a stored
  customer that the ERP no longer has.
- **401** without a session, and **400** for a blank code.
- **503:** when the ERP is down, has reached its usage limit, or returns an
  invalid receivable. The answer is Problem Details with the `lastUpdatedAt`
  that `GET /customers/:code` answers right after the failure, also when a sync
  finished while the refresh waited. The stored customer and receivables are
  unchanged.
- **A customer-only sync** no longer advances `lastUpdatedAt`, and a sync run
  that rejected records no longer counts as a confirmation.
- **`GET /customers/:code`** always carries `lastUpdatedAt`.

## Impact

- **API:**
  - One new route.
  - One new response field on `GET /customers/:code`. It is additive, so
    existing clients ignore it.
  - `openapi.json` regenerated.
- **Database:** no migration. A refresh writes the customer and its receivables
  with the F06 rule, which never stores older ERP data over newer data, and adds
  one `SyncRun` row per refresh that stored the customer. The sync status
  route, its running-run check, and the stale-run cleanup filter by the sync
  entities or by `RUNNING`, so these rows change none of them.
- **F06 credit guard:** it uses the same refresher, so the refresh before an
  order also records a confirmation. Its integration tests pass unchanged.
- **ERP usage:** two ERP calls per refresh (customer and receivables), under the
  global API limit of 100 requests per minute per IP. 403 and 404 cost no ERP
  call. The ERP usage limit is answered as 503 without waiting (RN-15).
- **Security:**
  - Same session and portfolio rules as the customer detail.
  - The ERP key stays in the API (RN-14).
  - Request logs record `/customers/:code` without the code (checked manually).
- **Other modules:** the customers module (F04) gains the route and the field.
  Its existing tests were extended additively (a `syncRun` read in the fake
  database, `lastUpdatedAt` in the exact detail).
- **Web:** the "Atualizar" button and the data time on the customer record are
  a separate change in the web repository.

## Validations executed

| Command                                                                                                                                                                                    | Result                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Red: `pnpm exec vitest run src/app/customer-refresh.test.ts src/app/customers.test.ts`                                                                                                     | `Tests 16 failed \| 41 passed (57)`: `expected 200 "OK", got 404 "Not Found"`, `expected undefined to be '2026-12-02T12:00:00.000Z'`.                                                                                                                                                                                                                                |
| Red: `pnpm exec vitest run --config vitest.integration.config.ts src/app/customer-refresh.integration.test.ts`                                                                             | `Tests 6 failed (6)`: `expected 503 "Service Unavailable", got 404 "Not Found"`.                                                                                                                                                                                                                                                                                     |
| Green and Refactor: the same HTTP command                                                                                                                                                  | `Tests 58 passed (58)` (57 at Green; the review added the portfolio-move scenario)                                                                                                                                                                                                                                                                                   |
| Green and Refactor: `pnpm exec vitest run --config vitest.integration.config.ts src/app/customer-refresh.integration.test.ts src/app/customers.integration.test.ts`                        | `Tests 16 passed (16)`                                                                                                                                                                                                                                                                                                                                               |
| `pnpm format:check`                                                                                                                                                                        | `All matched files use Prettier code style!`                                                                                                                                                                                                                                                                                                                         |
| `pnpm verify`                                                                                                                                                                              | exit code 0: `Test Files 27 passed (27)`, `Tests 352 passed (352)`; architecture `Tests 3 passed (3)`; `Totals: 12 passed, 0 failed (12 items)`.                                                                                                                                                                                                                     |
| `pnpm test:coverage`                                                                                                                                                                       | `Tests 352 passed (352)`; all files 98.13% statements, 97.29% branches.                                                                                                                                                                                                                                                                                              |
| `pnpm test:integration`                                                                                                                                                                    | `Test Files 10 passed (10)`, `Tests 126 passed (126)`                                                                                                                                                                                                                                                                                                                |
| `pnpm build`                                                                                                                                                                               | exit code 0                                                                                                                                                                                                                                                                                                                                                          |
| Review fixes, Red: `pnpm exec vitest run src/app/customer-refresh.test.ts`                                                                                                                 | `Tests 5 failed                                                                                                                                                                                                                                                                                                                                                      | 17 passed (22)`: `expected '2026-12-02T14:00:00.000Z' to be '2026-12-02T12:00:00.000Z'`(customer-only sync),`expected '2026-12-02T12:00:00.000Z' to be '2026-12-02T11:00:00.000Z'`(rejected records),`expected '2026-11-30T12:00:00.000Z' to be '2026-12-02T12:00:00.000Z'` (503 read before the failure). The 503 contract test passed first and failed under a mutation that added a field. |
| Review fixes, Red: `pnpm exec vitest run --config vitest.integration.config.ts src/app/customer-refresh.integration.test.ts`                                                               | `Tests 3 failed                                                                                                                                                                                                                                                                                                                                                      | 6 passed (9)`: `expected '2026-12-04T02:56:06.251Z' to be '2026-11-30T15:00:00.000Z'`. The older-version test passed first and failed under a mutation that recorded the confirmation unconditionally.                                                                                                                                                                                        |
| Review fixes, Green and Refactor: `pnpm exec vitest run src/app/customer-refresh.test.ts src/app/customers.test.ts`                                                                        | `Tests 62 passed (62)`                                                                                                                                                                                                                                                                                                                                               |
| Review fixes, Green and Refactor: `pnpm exec vitest run --config vitest.integration.config.ts src/app/customer-refresh.integration.test.ts src/app/order-credit-check.integration.test.ts` | `Tests 28 passed (28)`                                                                                                                                                                                                                                                                                                                                               |
| Review of the fixes: `pnpm exec vitest run src/app/customer-refresh.test.ts`                                                                                                               | `Tests 23 passed (23)`; the new test (customer left the portfolio while the refresh failed → 403) failed under a mutation that answered 503 with the time read before the refresh: `expected 403 "Forbidden", got 503 "Service Unavailable"`. `pnpm test` → `Tests 357 passed (357)`; `pnpm openapi:check` clean after regenerating the `lastUpdatedAt` description. |
| Review fixes: `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`                                                                              | All exit code 0: `Tests 356 passed (356)`, `Totals: 12 passed, 0 failed (12 items)`; coverage 98.14% statements, 97.29% branches; integration `Test Files 10 passed (10)`, `Tests 129 passed (129)`.                                                                                                                                                                 |
| `pnpm exec openspec validate f03-customer-refresh --strict`                                                                                                                                | `Change 'f03-customer-refresh' is valid`                                                                                                                                                                                                                                                                                                                             |
| Manual check: `pnpm dev` against the team ERP, seller `patricia.lins`                                                                                                                      | Refresh of C0003 → 200, `lastUpdatedAt` 14:46:28 → 15:08:56 (UTC), next `GET` with the same time; C0001 (other portfolio) → 403; unknown code → 404.                                                                                                                                                                                                                 |
| Manual check: a second API on port 3002 with an unreachable `ERP_BASE_URL`                                                                                                                 | 503 Problem Details with `lastUpdatedAt` `2026-12-02T15:08:56.309Z`; the log has `/customers/:code`, no customer code, and no ERP key.                                                                                                                                                                                                                               |

`pnpm test:container` was not run: no Docker image, migration, or health check
changed.

## Related artifacts

- Task: `docs/tasks/customer-refresh.md`
- Proposal: `openspec/changes/f03-customer-refresh/proposal.md`
- Specification: `openspec/changes/f03-customer-refresh/specs/customer-refresh/spec.md`
- Design: `openspec/changes/f03-customer-refresh/design.md`
- Tasks: `openspec/changes/f03-customer-refresh/tasks.md`
- ADR: Not applicable. The change exposes the existing F06 refresher through one
  route and adds one additive field. It wires the refresher the same way
  `src/app/order-credit-check.ts` already does, adds no dependency, table, or
  migration (the refresh confirmation is a row of the existing run log, local to
  the refresher and the customer detail), and is reversible by reverting the PR, so it reaches no trigger in
  `docs/adr/README.md`. The newer-data rule it relies on is ADR 0009; the credit
  rule is ADR 0008.

## Usage

```bash
curl -X POST -H "Authorization: Bearer <token>" \
  http://localhost:3001/customers/C0003/refresh
```

The answer is the customer detail of `GET /customers/C0003`, refreshed from the
ERP. On 503, keep the detail already shown with its own `lastUpdatedAt`; the
problem's `lastUpdatedAt` is what `GET /customers/C0003` answers at that moment.

## Implementation notes

- The first version used `syncedAt` as a confirmation. The review of PR #14
  showed that the customer sync moves it without confirming the receivables, and
  that a `SUCCESS` run may have rejected records. The rule now uses clean runs
  and recorded refreshes (design D3 and D5).
- The refresh confirmation uses the app's `now()`, not Prisma's `@updatedAt`
  clock, so the answer and the next `GET` carry the same time.
- The customer write is skipped only when the ERP returns an older version than
  the stored one (`erpUpdatedAt` newer in the database); then nothing is
  confirmed and `lastUpdatedAt` keeps its previous value.
- Known limit: the incremental sync moves its cursor past a rejected record, so
  a later clean run does not re-read it until it changes in the ERP or the
  customer is refreshed.
- The route has no rate limit of its own; the global API limit and the ERP's
  usage-limit answer (503) bound it. A minimum interval per customer or user
  would be a new rule (interval and message) for a separate task (review of PR
  #14).
