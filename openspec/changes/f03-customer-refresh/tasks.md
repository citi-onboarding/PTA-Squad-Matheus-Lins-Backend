## 1. SDD

- [x] 1.1 Fill in the task (`docs/tasks/customer-refresh.md`) and record the two resolved decisions
- [x] 1.2 Write proposal, `customer-refresh` spec, and design; run `openspec validate f03-customer-refresh --strict`

## 2. Red (developer writes the tests first)

- [x] 2.1 Write HTTP tests in `src/app/customer-refresh.test.ts` for every "Refresh one customer from the ERP on demand" and "Refresh failures keep the stored data and report its time" scenario, with an in-memory repository and a fake `refreshCustomer`
- [x] 2.2 Extend the customer detail HTTP tests with `lastUpdatedAt` for the four "Customer detail reports when its data was last confirmed" scenarios
- [x] 2.3 Write repository integration tests for the `lastUpdatedAt` read and for a real refresh through `createApp` with a fake ERP client
- [x] 2.4 Run the narrowest tests and confirm they fail on assertions, not on setup

## 3. Green

- [x] 3.1 Add `lastUpdatedAt` to the customer snapshot (customer `syncedAt` and last successful `customers`/`receivables` runs) and to the detail schema
- [x] 3.2 Add the refresh to the customer service with the order of checks of design D2
- [x] 3.3 Add `POST /customers/:code/refresh`, its 503 Problem Details with `lastUpdatedAt`, and its OpenAPI path
- [x] 3.4 Wire the refresher in `createApp` (ERP client from the environment, `refreshCustomer` override for tests)
- [x] 3.5 Regenerate `openapi.json`; run the narrow tests until they pass

## 4. Refactor

- [x] 4.1 Remove duplication between the detail and refresh responses without changing behavior
- [x] 4.2 Rerun the customer and app tests

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 5.2 Check the route manually against the local API and the ERP
- [x] 5.3 Write `docs/changes/f03-customer-refresh.md`, decide the ADR, and update the changes index
- [x] 5.4 Review with `citi-review-change` and fix findings spec-first

## 6. Review fixes (lastUpdatedAt confirmation and the 503)

- [x] 6.1 Update the spec and design: confirmation from clean runs and recorded refreshes, the 503 read after the failure, and its validation (D3, D4, D5)
- [x] 6.2 Red: regression tests in `src/app/customer-refresh.test.ts` for the customer-only sync, the run with rejected records, the sync that finishes while the refresh waits, the refresh time from the recorded confirmation, and the 503 contract
- [x] 6.3 Red: integration tests in `src/app/customer-refresh.integration.test.ts`, through the real refresher, for the recorded confirmation row, the customer-only write, the older ERP version, and the clean-run rule
- [x] 6.4 Green: record the confirmation in the refresh transaction, read it with the clean runs, re-read the detail after `unavailable`, and parse the 503 extension with its schema
- [x] 6.5 Refactor, then run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 6.6 Update `docs/changes/f03-customer-refresh.md`, review with `citi-review-change`, and update the pull request
