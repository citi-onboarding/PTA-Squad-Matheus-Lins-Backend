## Context

- `prisma/schema.prisma` already holds `User`, `Customer` (unique `code`),
  `Product` (unique `code`, `active`, `listPriceCents`), and the ERP sync tables.
  Three migrations are applied and must not change. Every model uses an `Int`
  autoincrement `id` and English names (ADR-0004).
- The ERP sync (`erp-sync-persist`, `erp-sync-schedule`) keeps `Product` up to
  date every hour; the catalog reads it and never calls the ERP.
- `f01-auth-api` added `requireAuth` in `src/shared/http`; `createApp` builds one
  instance and hands it to each module router, as `createErpSyncRouter` shows.
  Repositories are injected into `createApp` so route tests run without a
  database.
- `src/shared/http/validate.ts` assigns the parsed query to `request.query`. In
  Express 5 `request.query` is a getter without a setter, and ES modules run in
  strict mode, so that assignment throws a `TypeError`. No route validates a
  query yet, and the helper's unit test uses a plain object, so this was never
  exercised.
- Base data model tests (`src/shared/database/base-data-model.integration.test.ts`)
  start a Postgres container, run `pnpm db:migrate:deploy`, and inspect the
  catalog; the new tests follow the same pattern.

## Goals / Non-Goals

**Goals:** the order tables with their keys and audit guarantees in one additive
migration, and a product search that is validated, documented in `openapi.json`,
and testable without a database at the route level.

**Non-goals:** any order route or use case, and any change to how products are
synchronized.

## Decisions

### Order tables in one new migration, generated and reviewed

Add `OrderStatus`, `OrderSource`, `Order`, `OrderItem`, and `OrderStatusHistory`
to `schema.prisma` and generate the SQL with `prisma migrate dev --create-only`
against a disposable Postgres container, then review it before committing. The
generated Prisma client is regenerated and committed, as for earlier migrations.

- `Order` is a reserved SQL word; Prisma always quotes table names, so the model
  keeps its domain name instead of `PurchaseOrder` or `SalesOrder`.
- Rejected: hand-written SQL (drifts from the schema); editing an applied
  migration (forbidden).

### No cascade, stated explicitly

Every relation declares `onDelete: Restrict` (and `onUpdate: Cascade`, the
Prisma default for the ERP codes). Prisma's default for an optional relation is
`SetNull`, so `OrderStatusHistory.userId` would silently lose its author when a
user is deleted; stating `Restrict` everywhere keeps the history intact (RN-12).

- Rejected: `Cascade` from order to items and history — deleting a draft would
  be easier, but audit records would vanish. A future draft task decides how
  drafts are discarded (for example, a status) without changing this rule.

### Prices frozen on the item

`OrderItem` stores `unitPriceCents` and `subtotalCents` instead of reading the
product price on demand. The sync overwrites `Product.listPriceCents` every hour,
and a submitted order must keep the price it was sent with (RN-05 applies the
price at send time). `Order.totalCents` is stored for the same reason and for
cheap listing. Keeping these values consistent is the job of the order tasks.

- Rejected: computing subtotal and total on read — history would change with the
  catalog.

### Optional unique identifiers

`submissionKey` and `erpOrderNumber` are nullable and `@unique`. Postgres allows
many `NULL` values in a unique index, so drafts without them coexist, while a
repeated key or ERP number is rejected (RN-07). Uniqueness lives in the database
so double clicks and concurrent retries cannot slip past an application check.

### Quantity and item count stay in the API

Quantity above zero and at most 50 items (RN-06) are not database `CHECK`
constraints: Prisma's schema cannot express them, a 50-row limit cannot be a
row-level check, and the draft task must return 400 Problem Details with field
errors anyway.

### `products` module: schemas, repository, routes

`src/modules/products/` holds `products.schemas.ts` (query and response schemas,
registered in `openApiRegistry`), `products.repository.ts` (a
`ProductRepository` interface with `searchActive(term?)` and a Prisma
implementation), and `products.routes.ts` (`createProductsRouter({ repository,
requireAuth })`). `createApp` mounts it at `/products` and accepts an optional
`productRepository` override, like `syncStatusRepository`.

- The route calls the repository directly: the search has no business rule
  beyond the query, so a service would only forward the call. A use case is added
  when the order tasks need one.
- Without `q`, the route lists every active product (the task makes `q`
  optional); about 60 products, so no pagination yet.
- Rejected: a `GET /products/:code` — not required.

### Search with Prisma `contains` in insensitive mode

The Prisma repository runs `findMany` with `active: true` and, only when a term
is given, an `OR` of
`code` and `description` `contains: term, mode: "insensitive"` (`ILIKE`), ordered
by `description` then `code`, selecting only the four fields. Prisma passes
`contains` to `ILIKE` without escaping (confirmed by the integration test during
Green), so the repository escapes `%`, `_`, and the escape character `\` itself.

- Rejected: `unaccent` or a full-text index — needs a Postgres extension and a
  migration for about 60 products; decided against in the task.
- Ordering uses the database collation; the deployed and test databases both use
  the `postgres:17-alpine` default.

### Query validation without assigning `request.query`

`validate` keeps its contract (handlers read `request.query` already parsed), but
redefines the property on the request object with `Object.defineProperty`
instead of assigning it, which works with the Express 5 getter. A new test runs
`validate({ query })` inside a real Express app and fails before the fix. The
same treatment is applied to `params` only if a test shows it is needed; `body`
is a plain property and stays as is.

- Rejected: parsing the query inside each handler — every future query route
  would repeat it and could forget it; storing the result in `response.locals` —
  changes the helper's contract for its callers.

### Errors and OpenAPI

The query schema makes `q` optional; when present, it trims `q` and requires 1
to 100 characters; a `ZodError` becomes
400 Problem Details through `problemHandler`, and a missing session becomes 401
through `requireAuth`. The response is parsed with its schema before it is sent.
The path is registered with `bearerAuth` security and 200, 400, and 401
responses, and `openapi.json` is regenerated with `pnpm openapi:generate`.

## Tests

- `src/shared/database/order-model.integration.test.ts` (Testcontainers):
  columns, types, nullability, enums, indexes, defaults, unique keys, foreign
  keys, restrict on delete, and frozen item prices.
- `src/modules/products/products.repository.integration.test.ts`
  (Testcontainers): active filter, case-insensitive code and description match,
  accents as written, literal `%` and `_`, ordering, and selected fields.
- `src/modules/products/products.routes.test.ts` (Supertest, in-memory
  repository): 401, 400 cases, trimmed term, response shape, roles, empty list.
- `src/shared/http/validate.test.ts`: a query validated inside a real Express
  app.
- `src/app/create-app.test.ts`: `/products` is mounted and requires a session.

## Risks / Trade-offs

- [The `validate` change touches shared code used by `/auth`] → only the query
  branch changes; existing body tests and auth route tests must stay green.
- [`Restrict` makes deleting test or seed data order-dependent] → tests create
  fresh containers; seeds do not create orders yet.
- [Collation may order accented descriptions differently from Portuguese
  expectations] → acceptable for about 60 products; revisit with the catalog
  screen if needed.
- [Stored totals can disagree with items] → the order tasks own the calculation
  and its tests; this task stores the columns only.

## Migration Plan

Additive only: two enums, three tables, foreign keys, unique and plain indexes.
No existing table changes, so `pnpm db:migrate:deploy` applies it to deployed
databases without downtime. Rollback before any order exists is a corrective
migration dropping the new objects; applied migrations are never edited.
`pnpm test:container` checks that the image applies every migration.

## ADR

ADR 0007 "Order data model" records the status set, the frozen prices, the
optional unique identifiers, and the no-cascade audit rule, because every order
feature (F05 onward, US-008) depends on them and they are hard to reverse once
orders exist.
