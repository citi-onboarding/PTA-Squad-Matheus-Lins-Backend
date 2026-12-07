## 1. SDD

- [x] 1.1 Write the task, proposal, churn-risk-follow-up spec, design, and tasks for F27 (US-004, US-026, US-027, RN-08, RN-18, RN-20)
- [x] 1.2 Run `pnpm exec openspec validate f27-churn-risks --strict`

## 2. Red

- [x] 2.1 Add the `ChurnRisk` and `ChurnContact` models, the `ChurnBand` enum, and the new migration with its checks (schema only, so tests compile)
- [x] 2.2 Developer writes unit tests for the sample data builder and the production guard
- [x] 2.3 Developer writes HTTP tests with in-memory repositories for every scenario: latest result only, order, seller portfolio, inactive and blocked left out, item fields, nulls, default bands, older band, `band=LOW`, seller and segment filters, foreign seller filter, 400 filters, 403 admin and seller without code, empty list, 401; contact 201 with and without note, 400 long note, 404 foreign and unknown customer, 403, 401; last contact by role, most recent wins; detail `churnRisk` latest and null
- [x] 2.4 Developer writes integration tests on Testcontainers Postgres for the database checks, the uniqueness, the listing queries (latest per customer, filters, revenue window, last purchase, seller name, contact visibility), contact insertion, the detail `churnRisk`, and the sample script rerun
- [x] 2.5 Add stubs with the final signatures that reject with "Not implemented", so tests fail on assertions
- [x] 2.6 Run the new tests and confirm they fail on assertions

## 3. Green

- [x] 3.1 Implement the churn-risks repository queries and the contact insert
- [x] 3.2 Implement the service, schemas, routes, and wiring in `create-app.ts`
- [x] 3.3 Add `churnRisk` to the customer repository and detail response
- [x] 3.4 Implement the sample builder and `scripts/seed-churn-sample.ts` with `pnpm db:seed:churn`
- [x] 3.5 Regenerate `openapi.json`
- [x] 3.6 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check` on changed files, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and `pnpm test:container` (new migration)
- [x] 5.2 Write `docs/changes/f27-churn-risks.md` from the template, ADR 0012 for the table contract, and update both indexes; leave `ml/README.md` to the open F26 change, which rewrites its churn section
- [x] 5.3 Review the change with `citi-review-change` and against the task text and acceptance criteria

## 6. Update with main

- [x] 6.1 Merge `main` (F03 customer refresh, F26 churn features): the shared customer detail of `GET /customers/{code}` and `POST /customers/{code}/refresh` carries `churnRisk`; the F03 refresh test covers it
- [x] 6.2 Add the `ChurnRisk` write contract to `ml/README.md`, whose churn section F26 rewrote
- [x] 6.3 Regenerate `openapi.json` and rerun the documented gates
