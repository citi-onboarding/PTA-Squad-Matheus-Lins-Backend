---
change_id: f05-order-model
date: 2026-11-29
status: in-progress
owners: [FlavioNorberto]
tags: [F05, US-005, RN-04, RN-05, RN-06, RN-07, RN-12, orders, products]
related_adrs: [ADR-0007]
openspec_change: openspec/changes/f05-order-model/
---

# Model the order in the database and search active products

## Objective

Give the portal a place to store orders, their items, and their status history,
and let signed-in users search the active products to add to an order (F05,
US-005). Every later order task builds on these tables and this search.

## Change made

- `prisma/schema.prisma` and the additive migration
  `prisma/migrations/20261129203149_order_model/`: enums `OrderStatus` and
  `OrderSource`; models `Order`, `OrderItem`, and `OrderStatusHistory`; unique
  `submissionKey`, `erpOrderNumber`, and (`orderId`, `productCode`); indexes on
  `Order(customerCode)`, `Order(sellerUserId)`, and
  `OrderStatusHistory(orderId)`; every foreign key `ON DELETE RESTRICT`
  (ADR 0007). The migration only creates objects; earlier migrations are
  untouched. The Prisma client is regenerated.
- `src/modules/products/`: `products.schemas.ts` (query and response schemas,
  registered in OpenAPI), `products.repository.ts` (`ProductRepository` and
  `PrismaProductRepository.searchActive`), and `products.routes.ts`
  (`createProductsRouter`). Mounted at `/products` in `src/app/create-app.ts`,
  which accepts a `productRepository` override for tests.
- `src/shared/http/validate.ts`: the parsed query is defined on the request with
  `Object.defineProperty`, because Express 5 exposes `request.query` through a
  getter and assigning it threw `TypeError` (this was the first route to
  validate a query).
- `tests/support/postgres.ts`: `startPostgres` and `migrate`, now shared by the
  four integration suites. The `Dockerfile` build stage copies `tests/support`,
  because `pnpm build` typechecks the integration tests that import it; the
  runtime image is unchanged.
- `openapi.json` regenerated with `/products`, `CatalogProduct`, and
  `ProductSearchResult`.

## Resulting behavior

- `GET /products?q=<term>` with a valid session (any role) returns `200` with
  `{ items: [{ code, description, unit, listPriceCents }] }`: active products
  only (RN-04), ordered by description and then code. `q` is optional: without
  it, every active product is returned; with it, only those whose code or
  description contains the trimmed term in any letter case. Accents are compared as written,
  and `%`, `_`, and `\` match literally. No pagination.
- `401` Problem Details without a valid session; `400` Problem Details when `q`
  is present but blank, or longer than 100 characters.
- The search reads only the portal database, never the ERP (RN-14, RN-15); the
  price is the last synchronized list price.
- A new order defaults to `DRAFT`, `PORTAL`, and total 0. The database rejects a
  second line for the same product in an order, a repeated submission key, a
  repeated ERP order number, and references to unknown customers, sellers, or
  products.
- History entries keep the previous status (null on creation), the new status,
  the user (null for "System"), a note, and the time.
- Orders with items or history, and the customers, products, and users they
  reference, cannot be deleted (RN-12).

## Impact

- **API / OpenAPI:** new `GET /products`; no existing route changes.
- **Database:** one additive migration, safe to deploy with
  `pnpm db:migrate:deploy`.
- **Shared code:** `validate` changes only for query schemas; body and params
  behave as before, and `/auth` tests stay green.
- **Data deletion:** customers, products, and users referenced by orders can no
  longer be deleted; the sync never deletes, so it is unaffected.
- **Clients:** the web order screen can search products with this route.
- **Security:** the route requires a session (ADR 0005); the search term is not
  logged.

## Validations executed

| Command                                                                                                      | Result                                                                                            |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                                          | Passed                                                                                            |
| `pnpm verify` (typecheck, lint, unit tests, architecture, `openspec validate --all --strict`, OpenAPI check) | Passed; 8 of 8 OpenSpec items valid, including f05-order-model                                    |
| `pnpm test:coverage`                                                                                         | 209 tests passed; 97.75% statements                                                               |
| `pnpm test:integration`                                                                                      | 6 files, 82 tests passed                                                                          |
| `pnpm build`                                                                                                 | Passed                                                                                            |
| `pnpm test:container`                                                                                        | Passed; the image applies the four migrations, including `20261129203149_order_model`             |
| Manual call on the running API (disposable Postgres, `pnpm sync:erp`, `pnpm db:seed`)                        | No token 401; `q=cabo` 200 with active cables; blank `q` 400; no match 200 with `{ "items": [] }` |
| `openspec validate f05-order-model --strict`                                                                 | Valid                                                                                             |

After review, `q` became optional, as the task card states: `GET /products`
without `q` returns every active product. The route test and the repository
integration test cover it; the manual call above predates the fix.

## Related artifacts

- Task: `docs/tasks/order-model.md`
- Proposal: `openspec/changes/f05-order-model/proposal.md`
- Specifications: `openspec/changes/f05-order-model/specs/order-records/spec.md`
  and `openspec/changes/f05-order-model/specs/product-catalog/spec.md`
- Design: `openspec/changes/f05-order-model/design.md`
- Tasks: `openspec/changes/f05-order-model/tasks.md`
- ADR: [ADR 0007](../adr/0007-order-data-model.md)

## Usage

```bash
curl -H "Authorization: Bearer <token>" "http://localhost:3001/products?q=cabo"
```

Get the token from `POST /auth/login`. Products appear after the ERP sync has
run (`pnpm sync:erp` or the scheduler).

## Implementation notes

- Prisma sends `contains` to `ILIKE` without escaping wildcards, so the
  repository escapes `%`, `_`, and `\`.
- Ordering uses the database collation. The `postgres:17-alpine` image sorts
  uppercase before lowercase, so in the manual call "Cabo PP 3x2,5mm²" came
  before "Cabo de alumínio multiplex 16mm²". The contract (description, then
  code) holds; a case-insensitive Portuguese order would need a collation
  decision for the catalog screen.
- `OrderItem` prices and `Order.totalCents` are stored, not computed; the order
  tasks must keep them consistent (ADR 0007).
- Quantity above zero and at most 50 items (RN-06) are not enforced yet; they
  belong to the draft-order routes.
