## Why

F05 (US-005) lets a seller build an order by picking products from the catalog.
The portal already stores the ERP customers and products (F02) and signs users
in (F01), but it has nowhere to keep an order, its items, or the history of its
status changes, and clients cannot search the catalog. Every later order task —
drafts, credit checks, finance approval, and sending to the ERP — needs these
tables and this search first.

## What Changes

- Add the order data model in a new additive migration:
  - `OrderStatus`: `DRAFT`, `CREDIT_BLOCKED`, `SUBMITTING`, `SENT_TO_ERP`,
    `SUBMIT_ERROR`, `AWAITING_FINANCE`, `APPROVED`, `REJECTED`;
  - `OrderSource`: `PORTAL`, `PDF`;
  - `Order`, referencing a customer and a seller account, with status (default
    `DRAFT`), source (default `PORTAL`), total in cents (default 0), optional
    unique ERP order number, optional unique submission key, and creation and
    update timestamps;
  - `OrderItem`, referencing its order and a product, with quantity, unit price,
    and subtotal in cents, at most one line per product per order (RN-06);
  - `OrderStatusHistory`, referencing its order, with the previous and new
    status, an optional user (none means "System"), an optional note, and the
    time of the change (RN-12).
- Orders, items, and history are never deleted in cascade, and records an order
  points to cannot be deleted while it exists.
- Add `GET /products?q=` for any signed-in user: active products only (RN-04),
  all of them without `q`, or matched by a case-insensitive part of the code or the description, ordered by
  description and then code, returning code, description, unit, and list price
  in cents inside `items`. Responds 401 without a session and 400 when `q` is
  present but blank, or longer than 100 characters.
- Validate the query and the response with Zod and regenerate `openapi.json`.

### Non-goals

- Order routes (create, edit, list, delete) and the API rules for quantity above
  zero and at most 50 items (RN-06).
- Credit checks and blocking (RN-01, RN-03), active-customer checks (RN-02), and
  finance approval (US-008).
- Sending orders to the ERP and the idempotency flow (RN-07); only the columns
  are created.
- Price rules at send time (RN-05).
- Pagination, category filters, accent-insensitive search, and Postgres
  extensions.
- Restricting the catalog by role or portfolio.
- Calling the ERP from the search (RN-14, RN-15).
- Changes to the ERP sync, authentication, or existing migrations.

## Capabilities

### New Capabilities

- `order-records`: what the portal stores for an order — its status and source,
  its items with frozen prices, and its status history — with the uniqueness and
  deletion guarantees.
- `product-catalog`: searching the active products a signed-in user can add to
  an order.

### Modified Capabilities

None.

## Impact

- **Business:** unblocks the order tasks of F05 and later (US-005, US-008); a
  seller can find active products with their list price (RN-04).
- **API:** new `GET /products` (401 without a session, 400 for an invalid `q`,
  200 for every role); `openapi.json` regenerated. No existing route changes.
- **Database / migrations:** one new additive migration with two enums, three
  tables, unique keys, foreign keys without cascade, and indexes on
  `Order(customerCode)`, `Order(sellerUserId)`, and
  `OrderStatusHistory(orderId)`. Applied migrations stay untouched.
- **Security:** the route requires a session (ADR-0005); it reads only the
  portal database and never the ERP (RN-14); the search term is not logged.
- **Observability:** no new logs; the existing request log applies.
- **Dependencies:** none added.
- **Documentation:** ADR 0007 (order data model), the task
  `docs/tasks/order-model.md`, and `docs/changes/f05-order-model.md`.
- **Code:** `prisma/schema.prisma` and its migration, the generated Prisma
  client, a new `src/modules/products/` module, `src/app/create-app.ts`, and,
  if needed, `src/shared/http/validate.ts`.
