## 1. SDD

- [x] 1.1 Write proposal, order-draft spec, design, and tasks for F05 order draft (US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12)
- [x] 1.2 Run `pnpm exec openspec validate f05-order-draft --strict`

## 2. Red

- [x] 2.1 Developer writes unit tests for the item planners (add, repeated product, 50-item limit, quantity range, change, remove) and the access rules
- [x] 2.2 Developer writes HTTP tests with an in-memory repository for every acceptance criterion and error status (201/200 reuse, line sum, 51st item 422, invalid quantity 400, totals and excess, finance 403, other seller 403, 404, 409, 422 inactive product and customer, CREDIT_BLOCKED to DRAFT)
- [x] 2.3 Developer writes integration tests on Testcontainers Postgres for the Prisma repository (concurrent creation, line upsert and delete, totals, `updatedAt`, history)
- [x] 2.4 Add stubs with the final signatures so tests fail on assertions
- [x] 2.5 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail
- [x] 2.6 After the self-review, developer adds tests for the maximum amount, a response outside the contract (500), reuse of a CREDIT_BLOCKED order, the current list price on an old-priced line, a repeated product at 50 items, SENT_TO_ERP 409, and 401 on item routes
- [x] 2.7 After the PR review, developer adds an HTTP test for a seller changing a draft whose customer left their portfolio (403 on add, change, and remove; the order is still readable)

## 3. Green

- [x] 3.1 Implement the planners and access rules
- [x] 3.2 Implement the Prisma repository with the advisory lock and the order row lock
- [x] 3.3 Implement the service, schemas, routes, and the `createApp` wiring
- [x] 3.4 Regenerate `openapi.json`
- [x] 3.5 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 5.2 Write `docs/changes/f05-order-draft.md` from the template, evaluate the ADR, and update the index
- [x] 5.3 Review the change with `citi-review-change` and against the task text and acceptance criteria
