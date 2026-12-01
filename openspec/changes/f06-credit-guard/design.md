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
2. calls `listReceivables({ customer: code })`; any rejected record → `{ status: "unavailable" }`, because a missing debt would overstate the limit;
3. stores the customer, then its receivables, with the existing mappers and upserts;
4. reads every OPEN or OVERDUE receivable of the customer from the database (ERP and legacy sources) and returns `{ status: "refreshed", customerStatus, availableLimitCents }` from `calculateCustomerCredit`.

An `ErpRequestError` (after the client's retries: 503, timeout, network, malformed page) and a `RateLimitedError` (a 429 asking to wait longer than the client's 300-second cap, such as the daily limit, which is not an `ErpRequestError`) become `{ status: "unavailable" }`. Any other error, such as a database failure, is rethrown, because it is not a credit decision.

- **Why in `erp-sync`:** that module owns the mappers and upserts the task asks to reuse; the refresh is a single-customer sync.
- **Rejected: moving the mappers to `src/shared`.** It would rewrite another feature's module for no behavior change.
- `PrismaErpSyncRepository` gains `listUnpaidReceivables(customerCode)`.

### D3. Shared result type

`src/shared/customer-refresh.ts` declares only the type `CustomerRefreshResult` and the function type `RefreshCustomer`. Both modules import it, so the orders module depends on a contract, not on `erp-sync`.

### D4. `checkOrderCredit` in a new `orders` module

`src/modules/orders/order-credit-check.ts` exports `createOrderCreditCheck({ repository, refreshCustomer, now })`, returning `checkOrderCredit(orderId, userId)`:

- reads the order (`customerCode`, `status`, `totalCents`); a missing order throws `OrderNotFoundError`, because it is a caller bug, not a credit block;
- refreshes the customer through the injected `refreshCustomer`;
- decides in this order: `unavailable` → `ERP_UNAVAILABLE`; `not-found` or status not ACTIVE → `CUSTOMER_NOT_ACTIVE`; total above the available limit → `CREDIT_LIMIT_EXCEEDED` and `markCreditBlocked`; otherwise allowed;
- returns `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`; `reason` is `null` when allowed; `availableLimitCents` and `customerStatus` are `null` when the ERP could not confirm them; `excessCents = max(0, total − available)`.

The check returns the decision for an order in any status but changes only DRAFT orders and never unblocks one (confirmed by the task owner during review): releasing a CREDIT_BLOCKED order is finance approval (US-008) and moving an order forward is the submission flow. So a CREDIT_BLOCKED order that fits again gets `allowed: true` and stays CREDIT_BLOCKED, and an order outside DRAFT that is above the limit keeps its status.

`PrismaOrderCreditRepository.markCreditBlocked(orderId, userId, at)` runs one transaction: it moves the order from DRAFT to CREDIT_BLOCKED (`updateMany` filtered on `status = DRAFT`) and writes the history entry only when a row changed, so a second check of a blocked order adds nothing.

- **Why `userId` as a parameter:** RN-12 requires the user in the history, and the function has no HTTP request to read it from. Confirmed by the task owner.

### D5. Composition in `src/app`

`src/app/order-credit-check.ts` exports `createAppOrderCreditCheck({ database, erp, now })`, which wires the Prisma repositories, the refresher, and the check. The submission task calls it; nothing else changes in `create-app.ts`.

### D6. Tests

- Unit: the ERP client sends `cliente` on every page.
- Integration (`src/app/order-credit-check.integration.test.ts`, Testcontainers Postgres): orders, customers, products, users, and receivables are created directly in the database; the ERP client is real with a fake `fetch` answering the ERP routes, so only the ERP HTTP is simulated. 503 answers carry `Retry-After: 0` so retries do not wait.

### D7. ADR

To evaluate at consolidation. The cross-module wiring through a shared type and the app layer follows existing rules (ADR 0001, ADR 0008), so no ADR is expected.

## Risks / Trade-offs

- [Two ERP calls per submission add latency and use the ERP rate limit] → only at submission; the client already waits on 429.
- [A per-minute 429 with `Retry-After` up to 300 seconds makes the shared retry policy (F02) wait up to three times, so one check can take several minutes] → the policy is shared and out of scope here; the submission task should show progress or bound the wait.
- [The customer could change in the ERP between the check and the submission] → the window is the submission itself; the submission task sends with an idempotency key.
- [A database failure during refresh is thrown, not returned] → it is not a credit decision; the caller maps it to a 500.
- [Legacy receivables are trusted as stored] → they are already reconciled by the history load (RN-09, RN-16).

## Migration Plan

No migration. Deploy and roll back with the code.
