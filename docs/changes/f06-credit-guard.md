---
change_id: f06-credit-guard
date: 2026-12-01
status: in-progress
owners: [thiagoac07]
tags: [f06, us-006, rn-01, rn-02, rn-03, rn-09, rn-12, credit, erp]
related_adrs: [ADR-0009]
openspec_change: openspec/changes/f06-credit-guard/
---

# Block orders above the limit or for customers who are not active

## Objective

No order leaves above the customer's limit or for a customer who is not active (F06, US-006, RN-01, RN-02, RN-03). At submission, the portal re-reads the customer's status and receivables from the ERP and decides with that fresh data, not with the last sync. Task: `docs/tasks/credit-guard.md`.

## Change made

- **ERP client (`src/shared/erp/erp-client.ts`):** `listReceivables({ customer })` sends the ERP `cliente` filter on every page of `GET /v1/titulos`. Customer and product listings are unchanged.
- **Customer refresh (`src/modules/erp-sync/erp-sync.refresh.ts`):** `createCustomerRefresher({ erp, repository, now })` returns `refreshCustomerFromErp(code)`, which works in three steps:
  1. reads the customer (`getCustomer`) and its receivables from the ERP; nothing is written until both reads succeed;
  2. in one transaction, stores them with the existing sync mappers (`toCustomer`, `toReceivable`), never over newer stored ERP data, and reads back the stored customer and every OPEN or OVERDUE receivable, legacy ones included;
  3. returns the stored status and the available limit from the shared F04 rule (`calculateCustomerCredit`).

  The outcomes are:
  - `not-found` when the ERP answers 404;
  - `unavailable` when the ERP fails after the client's retries, asks to wait longer than the client allows (`RateLimitedError`, such as the daily limit), returns invalid customer or receivable data, or answers the customer filter with a receivable of another customer;
  - any other error, such as a database failure, is rethrown.

- **ERP writes (`src/modules/erp-sync/erp-sync.repository.ts`, ADR 0009):** `saveCustomers` and `saveReceivables` insert missing records and update a stored one only when its `erpUpdatedAt` is not later than the incoming one; spreadsheet receivables (no `erpUpdatedAt`) are still overwritten by the ERP (RN-09). Batches stay all-or-nothing. The new `saveCustomerWithReceivables(customer, receivables)` applies the same rule for the refresh and reads back the stored state in the same transaction.
- **Credit check (`src/modules/orders/`, new module):** `createOrderCreditCheck({ repository, refreshCustomer, now })` returns `checkOrderCredit(orderId, userId)`. `PrismaOrderCreditRepository` reads the order and moves it from DRAFT to CREDIT_BLOCKED with one status-history entry, in one transaction, only while it is still DRAFT.
- **Shared contract (`src/shared/customer-refresh.ts`):** the `CustomerRefreshResult` and `RefreshCustomer` types, so the orders module depends on a contract instead of on `erp-sync`.
- **Composition (`src/app/order-credit-check.ts`):** `createAppOrderCreditCheck({ database, erp, now })` wires the two modules for the order submission flow.

## Resulting behavior

`checkOrderCredit(orderId, userId)` resolves with `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`:

- **ACTIVE customer and total ≤ recalculated available limit:** `allowed: true`, `reason: null`, `excessCents: 0`; the order stays DRAFT.
- **Total above the limit:**
  - the result is `allowed: false` with `CREDIT_LIMIT_EXCEEDED`, the limit, the total, and `excessCents = total − limit`, counted from a negative limit too;
  - the order becomes CREDIT_BLOCKED, with a history entry from DRAFT to CREDIT_BLOCKED that has the user and the check time (RN-12); two concurrent checks of the same draft record one entry.
- **Customer BLOCKED or INACTIVE in the ERP:** `CUSTOMER_NOT_ACTIVE` with the customer status. The stored customer status is updated, and the order stays DRAFT.
- **Customer missing in the ERP (404):** `CUSTOMER_NOT_ACTIVE`, with the limit and status `null` and `excessCents: 0`; the order stays DRAFT.
- **ERP failing after every retry, ERP daily limit, invalid ERP data, or a receivable of another customer:** `ERP_UNAVAILABLE`, with the limit and status `null`. The order, its history, the stored customer, and its receivables are unchanged.
- **Receivables counted in the limit:** a receivable issued in the ERP since the last sync is stored and counted; one paid since the last sync is stored as PAID and stops counting. Unpaid legacy receivables (`SPREADSHEET`) still count, because the ERP lists receivables issued since 2026-10-01 only.
- **Newer stored data:** when a concurrent sync already stored the customer or a receivable with a later ERP update time than the refresh's answer, the stored data is kept and the decision uses it.
- **Caller errors (rejected before the ERP is called, nothing changed):**
  - an unknown order rejects with `OrderNotFoundError`;
  - an order that is not DRAFT rejects with `OrderNotDraftError` (`orderId`, `status`). Releasing a CREDIT_BLOCKED order is finance approval (US-008); moving an order forward is the submission flow.
- **Blocks are never thrown;** the caller decides the HTTP answer.

## Impact

- **API:** none. There is no route; the submission task ("Send the order to the ERP") calls `createAppOrderCreditCheck`.
- **Database:** no migration. The F05 model already has `CREDIT_BLOCKED` and `OrderStatusHistory`. The check updates the customer, its ERP receivables, and, when blocking, the order and its history. The F02 sync now skips ERP records older than the stored ones (ADR 0009).
- **ERP:** two calls per check, with the client's existing retries and rate-limit waits; none for an unknown or non-draft order. The ERP key stays in `src/shared/erp` (RN-14).
- **Modules:** `erp-sync` gains the refresh, and the new `orders` module never imports `erp-sync`. The `ErpSyncRepository` interface is unchanged, so the F02 test doubles keep compiling.
- **Contract deviations approved by the project manager (2026-12-01):** the task named `checkOrderCredit(orderId)`; the function also takes `userId`, which RN-12 requires in the history. A non-DRAFT order is a caller error instead of a decision.
- **Risks:**
  - a per-minute 429 with `Retry-After` up to 300 seconds makes the shared retry policy (F02) wait up to three times, so one check can take several minutes; the submission task should show progress or bound the wait;
  - each submission adds ERP latency and uses the rate limit;
  - the check uses the stored `Order.totalCents`; if the submission recalculates prices from the ERP table (RN-05), it must run the check again with the new total;
  - the customer can still change between the check and the ERP submission, a window the submission task closes with its idempotency key.

## Validations executed

| Command                                                                                                 | Result                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec openspec validate f06-credit-guard --strict`                                                 | `Change 'f06-credit-guard' is valid`                                                                                                                                                                                                                                                              |
| First Red (2026-11-30)                                                                                  | The customer-filter unit test failed on its assertion; the 12 first integration tests rejected with the stubs' `Not implemented` error, not on assertions. The daily-limit test later failed with `RateLimitedError` before its fix.                                                              |
| Review Red (2026-12-01): F06 and erp-sync repository integration files                                  | `Tests 7 failed \| 24 passed (31)`, every failure on an assertion: a foreign receivable released the order, older ERP data overwrote newer stored data (4 tests), and non-draft orders resolved instead of rejecting (2 tests). The two tests of existing behavior passed, as expected.           |
| Review Green and Refactor: same files                                                                   | `Tests 31 passed (31)`                                                                                                                                                                                                                                                                            |
| `pnpm verify` (typecheck, lint, tests, architecture, `openspec validate --all --strict`, OpenAPI check) | exit code 0; `Tests 270 passed (270)`; architecture `3 passed`; `Totals: 10 passed, 0 failed (10 items)`                                                                                                                                                                                          |
| `pnpm test:coverage`                                                                                    | `Tests 270 passed (270)`; 98.13% statements, 97.29% branches. Coverage measures `src/shared/**` only; the new module code is covered by the integration suites.                                                                                                                                   |
| `pnpm test:integration` (Testcontainers Postgres, Docker)                                               | `Tests 113 passed (113)` after Green. After the refactor, every F06 and erp-sync test passed; one test of the pre-existing real-ERP suite (`erp-client.integration.test.ts`, skipped in CI) failed intermittently on the ERP per-minute limit and passed when run alone (`Tests 11 passed (11)`). |
| `pnpm build`                                                                                            | exit code 0                                                                                                                                                                                                                                                                                       |
| `pnpm format:check`                                                                                     | All files of this change pass `prettier --check`. On this Windows checkout the full command lists pre-existing files that are CRLF only in the working tree; none belong to this change.                                                                                                          |

`pnpm test:container` was not run: no delivery, migration, or container behavior changed.

## Related artifacts

- Task: `docs/tasks/credit-guard.md`
- Proposal: `openspec/changes/f06-credit-guard/proposal.md`
- Specifications: `openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md` and `openspec/changes/f06-credit-guard/specs/erp-data-synchronization/spec.md`
- Design: `openspec/changes/f06-credit-guard/design.md`
- Tasks: `openspec/changes/f06-credit-guard/tasks.md`
- ADR: [ADR 0009](../adr/0009-newest-erp-data-wins.md) — stored ERP data is only replaced by ERP data at least as new. The cross-module wiring follows ADR 0001, the credit rule is ADR 0008, and the status model is ADR 0007.

## Usage

The submission flow composes the check once and calls it per DRAFT order:

```ts
const checkOrderCredit = createAppOrderCreditCheck({ database, erp });
const result = await checkOrderCredit(orderId, request.user.id);
if (!result.allowed) {
  // map result.reason to the HTTP answer
}
```

`OrderNotFoundError` and `OrderNotDraftError` are caller errors; the submission flow maps them to its own answers.

## Implementation notes

- Tests simulate only the ERP HTTP: the real `createErpClient` receives a fake `fetch`. 503 answers carry `Retry-After: 0`, so the client's three retries do not wait.
- The guarded writes use `createMany` with `skipDuplicates` followed by one `updateMany` per record filtered on `erpUpdatedAt`; the sync keeps the batch (non-interactive) transaction, and the refresh uses an interactive one because it reads back what it wrote.
- The check does not lock the order against concurrent edits; the submission task owns the submit transaction.
