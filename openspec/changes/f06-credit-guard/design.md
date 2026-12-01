## Context

See `proposal.md` for motivation and `specs/order-credit-check/spec.md` for the behavior. Current state:

- `src/shared/erp/erp-client.ts` (F02) has `getCustomer(code)` with retries, returning `found`, `not-found`, or `invalid`, and `listReceivables(options)` that pages through `/v1/titulos` with `updatedSince` only. Retries honor `Retry-After` on 429 and 503 and rethrow `ErpRequestError` after the last attempt.
- `src/modules/erp-sync` owns the ERP → portal mappers (`toCustomer`, `toReceivable`) and the upserts (`saveCustomers`, `saveReceivables`) in `PrismaErpSyncRepository`.
- `src/shared/customer-credit.ts` (F04, ADR 0008) owns `calculateCustomerCredit(limit, titles, now)`.
- The F05 model has `Order.status` with `CREDIT_BLOCKED`, `Order.totalCents`, and `OrderStatusHistory(from, to, userId, at)`. No migration is needed.
- The ERP lists receivables issued since 2026-10-01 only; older unpaid receivables come from the legacy history load (`source = SPREADSHEET`).
- Modules must not import other modules (`architecture.config.mjs`).

## Goals / Non-Goals

**Goals:**

- One function the submission flow can call: `checkOrderCredit(orderId, userId)`.
- Reuse the ERP client, the sync mappers and upserts, and the shared credit rule without copying them.
- Keep module isolation: the orders module never imports `erp-sync`.

**Non-Goals:**

- An HTTP route, the ERP submission, finance approval, and blocked-order expiry.
- Locking the order against concurrent edits during the check; the submission task owns the submit transaction.

## Decisions

### D1. Customer filter on `listReceivables`

`listReceivables` accepts `{ updatedSince?, customer? }` (a receivable-specific options type, so the customer and product listings do not gain a meaningless option). `customer` becomes the `cliente` query parameter on every page request. Paging, validation, and retries stay as they are.

### D2. `refreshCustomerFromErp(code)` lives in `erp-sync`

`src/modules/erp-sync/erp-sync.refresh.ts` exports `createCustomerRefresher({ erp, repository, now })`. It returns `refreshCustomerFromErp(code)`, which:

1. calls `getCustomer(code)`; `not-found` → `{ status: "not-found" }`; `invalid` → `{ status: "unavailable" }`;
2. calls `listReceivables({ customer: code })`; any rejected record, or any record whose `cliente` is not `code` (the ERP ignored or misapplied the filter), → `{ status: "unavailable" }`, because a missing debt would overstate the limit and another customer's receivable is not this customer's debt. Nothing is written before both reads succeed;
3. in **one** database transaction, stores the customer and its receivables with the existing mappers and the guarded writes of D8, then reads back the stored customer (status and credit limit) and every OPEN or OVERDUE receivable of the customer (ERP and legacy sources);
4. returns `{ status: "refreshed", customerStatus, availableLimitCents }` from `calculateCustomerCredit` over what step 3 read.

Writing and reading in the same transaction makes the decision match exactly what was stored; reading back the stored customer (instead of the ERP answer) makes a newer row written by a concurrent sync win (D8).

An `ErpRequestError` (after the client's retries: 503, timeout, network, malformed page) and a `RateLimitedError` (a 429 asking to wait longer than the client's 300-second cap, such as the daily limit, which is not an `ErpRequestError`) become `{ status: "unavailable" }`. Any other error, such as a database failure, is rethrown, because it is not a credit decision.

- **Why in `erp-sync`:** that module owns the mappers and upserts the task asks to reuse; the refresh is a single-customer sync.
- **Rejected: moving the mappers to `src/shared`.** It would rewrite another feature's module for no behavior change.
- `PrismaErpSyncRepository` gains one transactional method for the refresh that stores the customer and receivables and returns the stored customer and its unpaid receivables.

### D3. Shared result type

`src/shared/customer-refresh.ts` declares only the type `CustomerRefreshResult` and the function type `RefreshCustomer`. Both modules import it, so the orders module depends on a contract, not on `erp-sync`.

### D4. `checkOrderCredit` in a new `orders` module

`src/modules/orders/order-credit-check.ts` exports `createOrderCreditCheck({ repository, refreshCustomer, now })`, returning `checkOrderCredit(orderId, userId)`:

- reads the order (`customerCode`, `status`, `totalCents`); a missing order throws `OrderNotFoundError` and an order that is not DRAFT throws `OrderNotDraftError` (with the order id and its status), both before the ERP is called, because they are caller bugs, not credit blocks;
- refreshes the customer through the injected `refreshCustomer`;
- decides in this order: `unavailable` → `ERP_UNAVAILABLE`; `not-found` or status not ACTIVE → `CUSTOMER_NOT_ACTIVE`; total above the available limit → `CREDIT_LIMIT_EXCEEDED` and `markCreditBlocked`; otherwise allowed;
- returns `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`; `reason` is `null` when allowed; `availableLimitCents` and `customerStatus` are `null` when the ERP could not confirm them; `excessCents = max(0, total − available)`.

Only DRAFT orders are checked (decided by the project manager on 2026-12-01, replacing the first version that returned a decision for any status). A first version returned `allowed: true` for a CREDIT_BLOCKED order that fitted the limit again while keeping it CREDIT_BLOCKED; a caller reading only `allowed` could then send a blocked order without finance approval (RN-03, US-008). Rejecting non-DRAFT orders removes that path: releasing a CREDIT_BLOCKED order is finance approval (US-008) and moving an order forward is the submission flow.

- **Rejected: a fourth `reason` such as `ORDER_NOT_DRAFT`.** It would widen the result contract the task fixed, and a non-DRAFT order reaching the check is a bug in the caller, like an unknown order.

`PrismaOrderCreditRepository.markCreditBlocked(orderId, userId, at)` runs one transaction: it moves the order from DRAFT to CREDIT_BLOCKED (`updateMany` filtered on `status = DRAFT`) and writes the history entry only when a row changed, so two concurrent checks of the same draft record a single entry.

- **Why `userId` as a parameter:** RN-12 requires the user in the history, and the function has no HTTP request to read it from. The task named `checkOrderCredit(orderId)`; the extra parameter was approved by the project manager on 2026-12-01.

### D5. Composition in `src/app`

`src/app/order-credit-check.ts` exports `createAppOrderCreditCheck({ database, erp, now })`, which wires the Prisma repositories, the refresher, and the check. The submission task calls it; nothing else changes in `create-app.ts`.

### D6. Tests

- Unit: the ERP client sends `cliente` on every page.
- Integration (`src/app/order-credit-check.integration.test.ts`, Testcontainers Postgres): orders, customers, products, users, and receivables are created directly in the database; the ERP client is real with a fake `fetch` answering the ERP routes, so only the ERP HTTP is simulated. 503 answers carry `Retry-After: 0` so retries do not wait.
- Integration (`src/modules/erp-sync/erp-sync.repository.integration.test.ts`): the guarded writes of D8 for customers and receivables.

### D7. ADR

The cross-module wiring through a shared type and the app layer follows existing rules (ADR 0001, ADR 0008). D8 sets an invariant for every writer of ERP data, the F02 sync included, so it is recorded in ADR 0009.

### D8. Older ERP data never replaces newer stored data

Before F06 the scheduled sync was the only writer of customers and receivables, and its run lock kept runs from overlapping. The refresh adds a second writer that does not take that lock. Without a guard, a sync that read the ERP before a change and writes after the refresh would put the older state back.

`saveCustomers` and `saveReceivables` keep their signatures and their all-or-nothing batch, but each record is written in one transaction as: insert when missing (`createMany` with `skipDuplicates`), then update only when the stored `erpUpdatedAt` is not later than the incoming one (`updateMany` filtered on `erpUpdatedAt <= incoming`, or `erpUpdatedAt IS NULL` for spreadsheet receivables, so RN-09 still holds). Equal times still update, so re-running a sync is unchanged. Both writers use the same methods, so the rule holds in both directions.

- **Rejected: raw `INSERT … ON CONFLICT … DO UPDATE … WHERE`.** One statement per batch, but it bypasses the Prisma client's typing for every column; the batch sizes (one ERP page at a time, one customer at refresh) do not need it.
- **Rejected: taking the sync run lock in the refresh.** A submission would wait for or fail on a running sync, which can take minutes.
- **Not changed: products.** The refresh does not write products, so there is no second writer.
- **Sync run counts:** a record skipped because a newer one is stored still counts as stored, because the stored row is the newest ERP state of that record.

## Risks / Trade-offs

- [Two ERP calls per submission add latency and use the ERP rate limit] → only at submission; the client already waits on 429.
- [A per-minute 429 with `Retry-After` up to 300 seconds makes the shared retry policy (F02) wait up to three times, so one check can take several minutes] → the policy is shared and out of scope here; the submission task should show progress or bound the wait.
- [The customer could change in the ERP between the check and the submission] → the window is the submission itself; the submission task sends with an idempotency key.
- [A database failure during refresh is thrown, not returned] → it is not a credit decision; the caller maps it to a 500.
- [Legacy receivables are trusted as stored] → they are already reconciled by the history load (RN-09, RN-16).

## Migration Plan

No migration. Deploy and roll back with the code.
