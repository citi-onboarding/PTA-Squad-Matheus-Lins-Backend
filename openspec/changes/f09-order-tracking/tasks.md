## 1. SDD

- [x] 1.1 Write the task, proposal, order-tracking spec, design, and tasks for F09 (US-009, EP-04, RN-08, RN-12)
- [x] 1.2 Run `pnpm exec openspec validate f09-order-tracking --strict`

## 2. Red

- [x] 2.1 Developer writes unit tests for the read rule with the customer's seller code and for `canEdit`
- [x] 2.2 Developer writes HTTP tests with an in-memory repository for every scenario: listing scope by role, order, fields, filters (`q` by name and code, status, customer code, foreign customer), 400 for invalid filters, 403 for finance and admin, empty list, 401; detail with the new fields and `canEdit`; portfolio read and 403 outside; editing still refused; history order, fields, 403, 404, 401
- [x] 2.3 Developer writes integration tests on Testcontainers Postgres for the listing query (scope, filters, case-insensitive `q`, ordering ties) and the history query
- [x] 2.4 Add stubs with the final signatures that reject with "Not implemented", so tests fail on assertions
- [x] 2.5 Run the new unit and HTTP tests and confirm they fail on assertions; the integration test runs with Docker at Consolidation

## 3. Green

- [x] 3.1 Implement the read rule and `canEdit`
- [x] 3.2 Implement the listing and history queries and the detail fields in the repository
- [x] 3.3 Implement the service, schemas, routes, and wiring
- [x] 3.4 Regenerate `openapi.json`
- [x] 3.5 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check` on changed files, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 5.2 Write `docs/changes/f09-order-tracking.md` from the template, evaluate the ADR, and update the index
- [x] 5.3 Review the change with `citi-review-change` and against the task text and acceptance criteria
