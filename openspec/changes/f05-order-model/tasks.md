## 1. SDD

- [x] 1.1 Write `docs/tasks/order-model.md` with every pending decision resolved
- [x] 1.2 Write `proposal.md`, `design.md`, `specs/order-records/spec.md`, and `specs/product-catalog/spec.md`
- [x] 1.3 Run `openspec validate f05-order-model --strict`

## 2. Red (the developer writes the tests)

- [x] 2.1 Write `src/shared/database/order-model.integration.test.ts`: tables, columns, nullability, and enums; indexes on `Order(customerCode)`, `Order(sellerUserId)`, and `OrderStatusHistory(orderId)`; order defaults and `updatedAt`; unknown customer, seller, and product rejected; repeated `submissionKey`, `erpOrderNumber`, and (`orderId`, `productCode`) rejected while many orders without identifiers are accepted; history by a user, by the system with a note, and without a previous status; deleting an order with items or history, and a referenced customer, product, or user, rejected; item price kept after the product price changes
- [x] 2.2 Write `src/modules/products/products.repository.integration.test.ts`: active only, case-insensitive match on code and description, accents as written, literal `%` and `_`, order by description then code, and only the four fields
- [x] 2.3 Write `src/modules/products/products.routes.test.ts` with an in-memory repository: 401 without or with an invalid token; 400 for missing, empty, blank, and 101-character `q`; trimmed term; response shape; empty list; 200 for every role
- [x] 2.4 Add a `src/shared/http/validate.test.ts` case that validates a query inside a real Express app, and a `src/app/create-app.test.ts` case for the mounted `/products` route
- [x] 2.5 Add stubs with the final signatures, run the new tests, and confirm each one fails on its assertion for the expected reason

## 3. Green

- [x] 3.1 Add the enums and models to `prisma/schema.prisma` with explicit `onDelete: Restrict`, generate the migration with `--create-only` on a disposable Postgres, review its SQL, and regenerate the Prisma client
- [x] 3.2 Make `validate` redefine `request.query` instead of assigning it
- [x] 3.3 Implement `products.schemas.ts` (with OpenAPI registration), `products.repository.ts`, and `products.routes.ts`; mount the router in `createApp` with a `productRepository` override
- [x] 3.4 Run `pnpm test` and `pnpm test:integration` until every test passes

## 4. Refactor

- [x] 4.1 Extract the Postgres test container into `tests/support/postgres.ts` (used by the four integration suites), share the fake auth repository in `create-app.test.ts`, remove the Red-only model guard, and type the parsed query from its schema; every suite stays green

## 5. Consolidation

- [x] 5.1 Regenerate `openapi.json` with `pnpm openapi:generate`
- [x] 5.2 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm test:container`, and `pnpm build`
- [x] 5.3 Call `GET /products` on the running API with a seeded user and synced products
- [x] 5.4 Write ADR 0007 (order data model) from `docs/templates/adr.md` and add it to the index
- [x] 5.5 Write `docs/changes/f05-order-model.md` from `docs/templates/change.md` and add it to the index
- [ ] 5.6 Prepare the pull request with `citi-prepare-pr`

## 6. Review fix: optional search term

- [x] 6.1 Make `q` optional in the task, proposal, design, and `product-catalog` spec, as the task card states: without `q`, every active product is listed; `q=` or a blank `q` still returns 400
- [x] 6.2 Red: a route test for `GET /products` without `q` (200, repository called without a term) and a repository integration test for `searchActive()` without a term (only active, by description then code); both fail for the expected reason
- [x] 6.3 Green: `q` optional in `products.schemas.ts`, `searchActive(term?)` in `products.repository.ts`, and `openapi.json` regenerated
- [x] 6.4 Refactor: none needed beyond extracting the term filter into `matching(term)` during Green
- [x] 6.5 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
