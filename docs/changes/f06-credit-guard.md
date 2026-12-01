---
change_id: f06-credit-guard
date: 2026-11-30
status: in-progress
owners: [thiagoac07]
tags: [f06, us-006, rn-01, rn-02, rn-03, rn-12, credit, erp]
related_adrs: []
openspec_change: openspec/changes/f06-credit-guard/
---

# Block orders above the limit or for customers who are not active

## Objective

No order leaves above the customer's limit or for a customer who is not active (F06, US-006, RN-01, RN-02, RN-03). At submission, the portal re-reads the customer's status and receivables from the ERP and decides with that fresh data, not with the last sync.

## Change made

- **ERP client (`src/shared/erp/erp-client.ts`):** `listReceivables({ customer })` sends the ERP `cliente` filter on every page of `GET /v1/titulos`. Customer and product listings are unchanged.
- **Customer refresh (`src/modules/erp-sync/erp-sync.refresh.ts`):** `createCustomerRefresher({ erp, repository, now })` returns `refreshCustomerFromErp(code)`, which works in four steps:
  1. reads the customer (`getCustomer`) and its receivables from the ERP;
  2. stores them with the existing sync mappers (`toCustomer`, `toReceivable`) and upserts;
  3. reads every OPEN or OVERDUE receivable of the customer from the database, legacy ones included;
  4. returns the available limit from the shared F04 rule (`calculateCustomerCredit`).

  The outcomes are:
  - `not-found` when the ERP answers 404;
  - `unavailable` when the ERP fails after the client's retries, asks to wait longer than the client allows (`RateLimitedError`, such as the daily limit), or returns invalid customer or receivable data;
  - any other error, such as a database failure, is rethrown.

  `PrismaErpSyncRepository` gained `listUnpaidReceivables(customerCode)`.

- **Credit check (`src/modules/orders/`, new module):** `createOrderCreditCheck({ repository, refreshCustomer, now })` returns `checkOrderCredit(orderId, userId)`. `PrismaOrderCreditRepository` reads the order and moves it from DRAFT to CREDIT_BLOCKED with one status-history entry, in one transaction, only while it is still DRAFT.
- **Shared contract (`src/shared/customer-refresh.ts`):** the `CustomerRefreshResult` and `RefreshCustomer` types, so the orders module depends on a contract instead of on `erp-sync`.
- **Composition (`src/app/order-credit-check.ts`):** `createAppOrderCreditCheck({ database, erp, now })` wires the two modules for the order submission flow.

## Resulting behavior

`checkOrderCredit(orderId, userId)` resolves with `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`:

- **ACTIVE customer and total ≤ recalculated available limit:** `allowed: true`, `reason: null`, `excessCents: 0`; the order stays DRAFT.
- **Total above the limit:**
  - the result is `allowed: false` with `CREDIT_LIMIT_EXCEEDED`, the limit, the total, and `excessCents = total − limit`, counted from a negative limit too;
  - the order becomes CREDIT_BLOCKED, with a history entry from DRAFT to CREDIT_BLOCKED that has the user and the check time (RN-12);
  - checking a blocked order again adds no entry.
- **Orders outside DRAFT:** the decision is returned, but only a DRAFT order is changed and a CREDIT_BLOCKED order is never unblocked. A blocked order that fits again gets `allowed: true` and stays CREDIT_BLOCKED; releasing it is finance approval (US-008), and moving an order forward is the submission flow.
- **Customer BLOCKED or INACTIVE in the ERP:** `CUSTOMER_NOT_ACTIVE` with the customer status. The stored customer status is updated, and the order stays DRAFT.
- **Customer missing in the ERP (404):** `CUSTOMER_NOT_ACTIVE`, with the limit and status `null`.
- **ERP failing after every retry, ERP daily limit, or invalid ERP data:** `ERP_UNAVAILABLE`, with the limit and status `null`. The order, its history, and the stored customer are unchanged.
- **Receivables counted in the limit:** a receivable issued in the ERP since the last sync is stored and counted. Unpaid legacy receivables (`SPREADSHEET`) still count, because the ERP lists receivables issued since 2026-10-01 only.
- **Errors:**
  - no block is thrown; the caller decides the HTTP answer;
  - an unknown order rejects with `OrderNotFoundError`, without calling the ERP.

## Impact

- **API:** none. There is no route; the submission task ("Send the order to the ERP") calls `createAppOrderCreditCheck`.
- **Database:** no migration. The F05 model already has `CREDIT_BLOCKED` and `OrderStatusHistory`. The check updates the customer, its ERP receivables, and, when blocking, the order and its history.
- **ERP:** two calls per check, with the client's existing retries and rate-limit waits. The ERP key stays in `src/shared/erp` (RN-14).
- **Modules:** `erp-sync` gains the refresh, and the new `orders` module never imports `erp-sync`. The `ErpSyncRepository` interface is unchanged, so the F02 test doubles keep compiling.
- **Risks:**
  - a per-minute 429 with `Retry-After` up to 300 seconds makes the shared retry policy (F02) wait up to three times, so one check can take several minutes; the submission task should show progress or bound the wait;
  - each submission adds ERP latency and uses the rate limit;
  - the customer can still change between the check and the ERP submission, a window the submission task closes with its idempotency key.

## Validations executed

| Command                                                                                                 | Result                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm exec openspec validate f06-credit-guard --strict`                                                 | `Change 'f06-credit-guard' is valid`                                                                                                                                                                                                                                                                                                                   |
| Red: `pnpm test`, integration suite                                                                     | 1 new unit test (customer filter) and 12 new integration tests failed on assertions before production code; the "no filter" unit test passed with the stub by design. After the self-review, the new daily-limit test failed with `RateLimitedError` before the fix; the invalid-customer, fits-again, and non-draft tests passed on existing behavior |
| `pnpm verify` (typecheck, lint, tests, architecture, `openspec validate --all --strict`, OpenAPI check) | exit code 0; `Tests 270 passed (270)`; architecture `3 passed`; `Totals: 10 passed, 0 failed (10 items)`                                                                                                                                                                                                                                               |
| `pnpm test:coverage`                                                                                    | `Tests 270 passed (270)`; all files 98.13% statements, 97.29% branches                                                                                                                                                                                                                                                                                 |
| `pnpm test:integration` (Testcontainers Postgres, Docker)                                               | `Test Files 8 passed (8)`, `Tests 108 passed (108)`, including the 16 F06 cases                                                                                                                                                                                                                                                                        |
| `pnpm build`                                                                                            | exit code 0                                                                                                                                                                                                                                                                                                                                            |
| `pnpm openapi:check`                                                                                    | exit code 0 (no contract change)                                                                                                                                                                                                                                                                                                                       |
| `pnpm format:check`                                                                                     | All files of this change pass `prettier --check`. On this Windows checkout the full command lists 54 pre-existing files that are CRLF only in the working tree (`git ls-files --eol`: `w/crlf`); none belong to this change.                                                                                                                           |

`pnpm test:container` was not run: no delivery, migration, or container behavior changed.

## Related artifacts

- Proposal: `openspec/changes/f06-credit-guard/proposal.md`
- Specification: `openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md`
- Design: `openspec/changes/f06-credit-guard/design.md`
- Tasks: `openspec/changes/f06-credit-guard/tasks.md`
- ADR: Not applicable. The cross-module wiring uses a shared type and the app layer, which ADR 0001 and the architecture rules already allow. The credit rule is the shared one recorded in ADR 0008. The status model comes from ADR 0007. No new boundary, dependency, or hard-to-reverse decision was introduced.

## Usage

The submission flow composes the check once and calls it per order:

```ts
const checkOrderCredit = createAppOrderCreditCheck({ database, erp });
const result = await checkOrderCredit(orderId, request.user.id);
if (!result.allowed) {
  // map result.reason to the HTTP answer
}
```

## Implementation notes

- Tests simulate only the ERP HTTP: the real `createErpClient` receives a fake `fetch`. 503 answers carry `Retry-After: 0`, so the client's three retries do not wait.
- A receivable the ERP returns with a status of PAID stops counting after the refresh, because the upsert updates its status.
- The check does not lock the order against concurrent edits; the submission task owns the submit transaction.
