## 1. SDD

- [x] 1.1 Write the task, proposal, supply-contracts spec, design, and tasks for F21 (US-021, EP-09, RN-08, RN-11)
- [x] 1.2 Run `pnpm exec openspec validate f21-contracts --strict`

## 2. Red

- [x] 2.1 Developer writes unit tests for the notice rule: deadline (2027-03-31 minus 60 days), the four states, 30 and 31 days, deadline today, end date today, and the Recife calendar at 01:30 UTC
- [x] 2.2 Developer writes HTTP tests with an in-memory repository for every scenario: 401; 403 for SELLER, FINANCE, and ADMIN on the three routes with nothing stored; 201 with the deadline, state, customer name, and creator; null `documentId`; same start and end date; 400 for every invalid field and an end date before the start date; 404 for an unknown customer; 409 for a repeated number; list order, `status` and `customerCode` filters, 400 for an invalid filter, empty list; read by id, 404, and 400 for an invalid id
- [x] 2.3 Developer writes integration tests on Testcontainers Postgres: the migration creates the table, stored dates round-trip as calendar dates, the unique number answers 409 for two posts, an unknown customer answers 404, and the 6 sample contracts list with the answer-key states at 2026-12-03
- [x] 2.4 Add the migration, schema, and stubs with the final signatures that reject with "Not implemented", so tests fail on assertions
- [x] 2.5 Run the new unit and HTTP tests and confirm they fail on assertions; run the integration tests with Docker and confirm they fail on assertions

## 3. Green

- [x] 3.1 Implement the notice rule
- [x] 3.2 Implement the repository (insert with `P2002` and `P2003` mapping, read by id, list with customer filter)
- [x] 3.3 Implement the service, schemas, routes, and wiring in `createApp`
- [x] 3.4 Regenerate `openapi.json`
- [x] 3.5 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check` on changed files, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 5.2 Write `docs/changes/f21-contracts.md` from the template, evaluate the ADR, and update the index
- [x] 5.3 Review the change with `citi-review-change` and against the task text and acceptance criteria
