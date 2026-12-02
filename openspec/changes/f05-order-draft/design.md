## Context

See `proposal.md` for motivation and `specs/order-draft/spec.md` for the behavior. Current state:

- The F05 order model (ADR 0007) has `Order` (`status`, `totalCents`, `sellerUserId`, `updatedAt`), `OrderItem` (`@@unique([orderId, productCode])`, `quantity`, `unitPriceCents`, `subtotalCents`), and `OrderStatusHistory` (`from`, `to`, `userId`, `at`). No migration is needed.
- Shared rules from F04 (ADR 0008): `calculateCustomerCredit` and `customerPortfolio` / `canAccessCustomer` in `src/shared`.
- `createApp` injects a repository per module for tests (`authRepository`, `productRepository`, `customerRepository`) and receives `now`.
- Errors use `HttpProblem` and RFC 9457; request validation uses Zod and the same schemas feed OpenAPI.
- The F06 change (PR #12, merged) also adds files under `src/modules/orders/` with different names (`order-credit-check.ts`, `order-credit.repository.ts`); this change does not depend on it.

## Goals / Non-Goals

**Goals:**

- Item rules as pure functions, testable without HTTP or a database.
- Every change applied in one transaction that locks the order, so totals never drift under concurrent edits.
- One draft per user and customer, also under a double click.

**Non-Goals:**

- ERP calls (F06), submission, listing, deletion of orders.
- Price history or discounts.

## Decisions

### D1. Module layout (`src/modules/orders`)

- `order-draft.rules.ts`: `MAX_ORDER_ITEMS = 50`, `MAX_LINE_QUANTITY = 9999`, `MAX_AMOUNT_CENTS = 2147483647`, and pure planners `planAdd`, `planChange`, `planRemove` that take the current lines and return the new line, or a violation (`too-many-items`, `quantity-out-of-range`, `amount-out-of-range`, `item-not-found`). `amount-out-of-range` keeps a line subtotal and the order total inside the `Int` columns of the F05 model, so a valid-looking request never fails in the database with a 500; widening the columns would need a non-additive migration and its own decision.
- `order-access.ts`: pure access rules: `canCreateOrders(role)` (SELLER, MANAGER), `canReadOrder(principal, order)`, and `canEditOrder(principal, order)`; sellers only on their own orders, managers on any, finance read-only.
- `orders.repository.ts`: the `OrderRepository` interface and its Prisma implementation.
- `orders.service.ts`: orchestrates access, customer and product checks, the planners, totals, and status changes; returns result kinds, never HTTP.
- `orders.schemas.ts` and `orders.routes.ts`: Zod schemas registered in OpenAPI, and HTTP mapping only.

### D2. Transactions and locks

- `createDraft(userId, customerCode, now)` runs in a transaction that first takes `pg_advisory_xact_lock` on a key derived from the user id and customer code, then looks for an editable order (DRAFT or CREDIT_BLOCKED) of that user and customer, and creates a DRAFT with its history entry only when none exists. Reusing a CREDIT_BLOCKED order (confirmed by the task owner during review) prevents two drafts in progress: otherwise a new draft could be created while a blocked one exists, and editing the blocked one would leave two DRAFT orders. Two simultaneous requests serialize on the lock, so the second sees the first draft.
- `editOrder(orderId, edit)` runs in a transaction that locks the order row (`SELECT … FOR UPDATE`), gives the service a snapshot (order, customer, items, product lookup) and write operations (upsert line, delete line, set total and status, add history). The total is recomputed from the stored lines after the write, and `updatedAt` is set to the injected `now`.
- **Rejected: a unique index on open drafts.** It needs a partial index (a migration) and only covers creation, not item totals.

### D3. Status on edit

An item change on a CREDIT_BLOCKED order sets it to DRAFT and adds a history entry from CREDIT_BLOCKED to DRAFT with the user and time. Any status other than DRAFT or CREDIT_BLOCKED answers 409 before any write. This complements F06, which moves DRAFT to CREDIT_BLOCKED at submission and never unblocks.

### D4. Available limit and excess

The detail reads the customer's credit limit and OPEN and OVERDUE receivables from the database and uses `calculateCustomerCredit` (shared, F04). `excessCents = max(0, totalCents − availableLimitCents)`. No ERP call happens here; F06 refreshes at submission.

### D5. HTTP mapping

| Result                                                                       | Status                                                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| created / existing draft                                                     | 201 / 200                                                              |
| invalid body, quantity out of range                                          | 400 (Zod or `quantity-out-of-range`)                                   |
| no session                                                                   | 401 (`requireAuth`)                                                    |
| role cannot create or edit, other seller's order, customer outside portfolio | 403                                                                    |
| order, customer, product, or line not found                                  | 404                                                                    |
| order not editable                                                           | 409                                                                    |
| customer not ACTIVE, product inactive, 51st item, amount above the maximum   | 422; the 51st item detail is `"O pedido pode ter no máximo 50 itens."` |

Item routes answer 200 with the same order detail as `GET /orders/:id`.

The 51st-item detail is an exception to the English-errors rule: it is the limit message meant for the seller (RN-06), so it stays in Portuguese, as the shared `requireRole` 403 detail does. Every other order detail is in English.

### D6. Tests

- Unit: the planners and access rules.
- HTTP: `createApp` gains `orderRepository?`; tests inject an in-memory repository and drive every acceptance criterion through the real routes, authentication, and Problem Details.
- Integration (Testcontainers Postgres): the Prisma repository's draft reuse under concurrent creation, line upsert and delete, total recalculation, `updatedAt`, CREDIT_BLOCKED to DRAFT with history, and reuse of a CREDIT_BLOCKED order. The 409 on non-editable orders is a service rule, covered by the HTTP tests.
- A response that does not match `orderDetailSchema` is an internal error: the routes use `safeParse` and throw a plain `Error`, so the shared handler logs it and answers a generic 500 instead of a client 400 (same pattern as the customers module).

### D7. ADR

To evaluate at consolidation; the decisions apply the existing order model (ADR 0007) and shared rules (ADR 0008), so no ADR is expected.

### D8. Access by role and portfolio

- Managers follow PRD 4.2: a sales manager may do everything a seller may do, for every customer, except approve an order above the limit. So a manager creates a draft for any customer and reads or changes any order, including another user's draft and a CREDIT_BLOCKED order (returning it to DRAFT is not an approval; the submission re-runs the credit check).
- A draft created by a manager is owned by the manager (`sellerUserId` is the manager's id), and draft reuse is per user. The ERP submission is not affected: the body of `POST /v1/pedidos` carries only the customer, the items, and `referenciaPortal`, and the ERP takes the seller from the customer.
- A seller changes a draft only while its customer is in their portfolio; otherwise item changes answer 403, and the seller can still read the order (RN-08).

## Risks / Trade-offs

- [A manager's draft is not in the customer's seller's "My orders"] → the "My orders" task lists only the orders a seller created, so an order a manager builds for another seller's customer is not visible to that seller. That task must decide whether to also list the orders of the seller's portfolio customers.
- [Editing a CREDIT_BLOCKED order takes it off the finance path] → when forwarding a blocked order to finance exists (US-008), an item change returns the order to DRAFT and removes it from that path; the US-008 change must account for it.

- [Advisory locks are PostgreSQL-specific] → the project runs only on PostgreSQL (ADR 0001).
- [The available limit uses stored receivables, up to one hour old] → the screen shows it as guidance; F06 re-checks the ERP at submission.
- [A price change between adding and submitting] → the price is refreshed on every change; the submission task re-checks prices.

## Migration Plan

No migration. Deploy and roll back with the code and `openapi.json`.
