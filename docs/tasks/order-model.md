---
title: Model the order in the database and search active products
date: 2026-11-29
owners: [FlavioNorberto]
tags: [F05, US-005, RN-04, RN-06, RN-07, RN-12, orders, products]
related_specs:
  [openspec/changes/base-data-model/specs, openspec/changes/f01-auth-api/specs]
related_adrs: [ADR-0002, ADR-0004, ADR-0005]
---

# Model the order in the database and search active products

## Objective

A seller builds an order by picking products from the catalog (US-005). The
portal already stores the ERP customers and products (F02) and authenticates
users (F01), but has nowhere to store an order and no way to search the catalog.

This task creates the order tables — the order, its items, and its status
history — and an authenticated product search that returns only active products
(RN-04). It unblocks the tasks that create and edit draft orders, check credit,
and send orders to the ERP.

## Scope

### Included

- A new additive Prisma migration with:
  - enum `OrderStatus`: `DRAFT`, `CREDIT_BLOCKED`, `SUBMITTING`, `SENT_TO_ERP`,
    `SUBMIT_ERROR`, `AWAITING_FINANCE`, `APPROVED`, `REJECTED`;
  - enum `OrderSource`: `PORTAL`, `PDF`;
  - model `Order`, model `OrderItem`, and model `OrderStatusHistory` (fields
    below).
- A new module `src/modules/products/` with `GET /products?q=`: authenticated,
  active products only, optionally searched by code or description, ordered by
  description.
- The Zod request and response schemas of the route and the regenerated
  `openapi.json`.
- Reading the validated query without assigning `request.query`, which is a
  read-only getter in Express 5; the shared `validate` helper is fixed with its
  own test if the route test shows it throws.
- ADR 0007: order data model.

### Out of scope / Non-goals

- Order routes (create, edit, list, or delete drafts) and their rules: quantity
  above zero, at most 50 items, one line per product at the API level (RN-06).
- Credit checks and blocking (RN-01, RN-03), active-customer checks (RN-02), and
  the finance approval flow (US-008).
- Sending orders to the ERP, the idempotency key flow, and ERP order numbers
  (RN-07); this task only creates the columns.
- Price rules at send time (RN-05); the search shows the locally synced price.
- Pagination, category filters, accent-insensitive search, and new Postgres
  extensions.
- Role restrictions on the catalog and portfolio rules (RN-08) for products.
- Calling the ERP from the search; the route reads only the portal database
  (RN-14, RN-15).
- Changes to the ERP sync, the auth module, or Sprint 1 migrations.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | **Order:** `id` Int autoincrement; `customerCode` String, required, references `Customer.code`; `sellerUserId` Int, required, references `User.id`; `status` `OrderStatus`, default `DRAFT`; `source` `OrderSource`, default `PORTAL`; `totalCents` Int, default 0; `erpOrderNumber` Int, optional; `submissionKey` String, optional; `createdAt` DateTime, default now; `updatedAt` DateTime, updated automatically. **OrderItem:** `id` Int autoincrement; `orderId` Int, required, references `Order.id`; `productCode` String, required, references `Product.code`; `quantity` Int; `unitPriceCents` Int; `subtotalCents` Int (price frozen on the item). **OrderStatusHistory:** `id` Int autoincrement; `orderId` Int, required, references `Order.id`; `from` `OrderStatus`, optional (null on creation); `to` `OrderStatus`, required; `userId` Int, optional, references `User.id` (null means "System"); `note` String, optional; `at` DateTime, default now. Amounts are integer cents. **Product search response:** `{ items: [{ code, description, unit, listPriceCents }] }`. |
| Uniqueness | `OrderItem` (`orderId`, `productCode`) unique (RN-06); `Order.submissionKey` unique when present (RN-07); `Order.erpOrderNumber` unique when present (RN-07). Exact matches.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Listing    | `GET /products?q=`: only products with `active = true` (RN-04); `q` is optional: without it, every active product is returned; with it, `q` matches a case-insensitive substring of `code` or `description`, accents compared as written; ordered by `description` ascending, then `code`; no pagination. When present, `q` is trimmed and has 1 to 100 characters. Indexes on `Order(customerCode)`, `Order(sellerUserId)`, and `OrderStatusHistory(orderId)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Update     | Not applicable: no route changes orders in this task. `Order.updatedAt` refreshes on every update.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Deletion   | No cascade: an order with items or history, a customer, product, or user referenced by an order cannot be deleted (orders and history are audit records, RN-12). No deletion route in this task.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Errors     | `GET /products` without a valid session: 401 Problem Details. `q` present but empty, only spaces, or longer than 100 characters: 400 Problem Details. Database: a repeated (`orderId`, `productCode`), `submissionKey`, or `erpOrderNumber` is rejected by a unique constraint.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Acceptance criteria

- [ ] Given the migrations applied, when the database is inspected, then the tables `Order`, `OrderItem`, and `OrderStatusHistory` and the enums `OrderStatus` and `OrderSource` exist, and the Sprint 1 migrations are unchanged.
- [ ] Given an order with an item for product P, when a second item for P is stored in the same order, then the database rejects it.
- [ ] Given an order with submission key K, when another order is stored with K, then the database rejects it.
- [ ] Given an order with ERP order number N, when another order is stored with N, then the database rejects it.
- [ ] Given an order, when a status change is recorded without a user and with a note, then it is stored with `userId` null, the note, and its date and time.
- [ ] Given a new order with only the required fields, when it is stored, then `status` is `DRAFT`, `source` is `PORTAL`, and `totalCents` is 0.
- [ ] Given an order with items and history, when the order is deleted, then the database refuses it.
- [ ] Given no session, when `GET /products?q=cabo` is called, then the response is 401.
- [ ] Given a session and active and inactive products, when `GET /products` is called without `q`, then the response is 200 with every active product, ordered by description and then code.
- [ ] Given a session, when `GET /products` is called with `q=` or with `q` of only spaces, then the response is 400.
- [ ] Given a session, when `GET /products` is called with `q` longer than 100 characters, then the response is 400.
- [ ] Given active and inactive products matching `q`, when `GET /products?q=` is called, then only active products are returned, each with exactly `code`, `description`, `unit`, and `listPriceCents`.
- [ ] Given products, when `q` is part of a description in different letter case, then the matching products are returned.
- [ ] Given products, when `q` is part of a product code, then that product is returned.
- [ ] Given products, when `q` contains `%`, `_`, or `\`, then only products whose code or description contains that character are returned.
- [ ] Given several matching products, when `GET /products` is called, then they are ordered by description, then by code.
- [ ] Given no matching active product, when `GET /products` is called, then the response is 200 with `{ "items": [] }`.
- [ ] Given any session role (seller, manager, finance, admin), when `GET /products?q=` is called, then the response is 200.

## Technical constraints

- New additive migration; `20261125181425_base_data_model`,
  `20261126233720_auth_sessions`, and `20261127023316_sync_run_rejected_and_cursor`
  are applied and must not be edited.
- English names for tables, columns, and enum values; amounts in integer cents.
- `app → modules → shared`; the `products` module imports only `src/shared`.
- The route receives a `ProductRepository` interface and `requireAuth` through
  its factory, like `createErpSyncRouter`; it never instantiates Prisma.
- Request query and response validated with Zod; `openapi.json` generated from the
  same schemas.
- Tests: database constraints and the product repository against Postgres with
  Testcontainers; the route with Supertest and an in-memory repository.
- No new dependency and no Postgres extension.
- Never log the query string with personal data, tokens, or bodies.

## Context and references

- User story US-005; business rules RN-04, RN-06, RN-07, RN-08, RN-12, RN-14, RN-15.
- Data model: `prisma/schema.prisma` (`Customer`, `Product`, `User`) and change
  `openspec/changes/base-data-model/`.
- Auth: `src/shared/http/require-auth.ts`, change `openspec/changes/f01-auth-api/`,
  ADR-0005.
- Route pattern: `src/modules/erp-sync/erp-sync.routes.ts` and
  `erp-sync.schemas.ts` (`GET /sync/status`).
- ADR-0002 (base data model), ADR-0004 (English names with ERP mapping).
- Depends on "Model the database in Prisma" (done), "Synchronize with the ERP"
  (done, PR #8 and #9), and "Back-end authentication" (done, PR #7).

## Pending decisions

Resolved on 2026-11-29 (not critical):

- [x] **Who may search products.** Any authenticated role; the catalog is not
      restricted by portfolio.
- [x] **Search matching.** Case-insensitive substring of code or description;
      accents compared as written (no Postgres extension). `q` is optional, as
      the task states: without it, every active product is listed. When present,
      `q` is trimmed; an empty or blank `q`, or one above 100 characters,
      returns 400. (Corrected in review: the first version required `q`.)
      Ties in description are ordered by code.
- [x] **Response shape.** `{ items: [...] }` without pagination (about 60
      products); the envelope allows pagination later without breaking clients.
- [x] **Identifiers.** Int autoincrement, as in the other tables; `OrderItem` has
      its own `id` plus the unique (`orderId`, `productCode`).
- [x] **References and deletion.** Order → `Customer.code` and `User.id`;
      item → `Product.code`; history → `User.id` (optional). No cascade deletes;
      indexes on `Order(customerCode)`, `Order(sellerUserId)`, and
      `OrderStatusHistory(orderId)`.
- [x] **`erpOrderNumber` unique.** One portal order creates at most one ERP
      order (RN-07).
- [x] **Quantity and item limits.** Quantity above zero and at most 50 items
      (RN-06) are enforced by the API in the draft-order task, not by database
      constraints.

Open: None.
