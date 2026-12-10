## 1. SDD

- [x] 1.1 Fill in `docs/tasks/finance-approval.md` with `citi-task-spec`
- [x] 1.2 Write the proposal, the `finance-approval` and `order-tracking` delta specs, the design, and these tasks with `openspec-propose`
- [x] 1.3 Run `openspec validate f08-finance-approval --strict`

## 2. Red (`citi-tdd-cycle`)

- [x] 2.1 Developer writes the PostgreSQL integration tests with the simulated ERP (F07 style): forward, queue, approval with ERP send, double approval, inactive customer, price review, retry after failed approved send, refusal, detail fields, item change while awaiting, listing filter
- [x] 2.2 Developer writes the 400, 403, 404, and 409 cases in the same PostgreSQL test file (no in-memory route fake needed)
- [x] 2.3 Run the narrow tests and confirm they fail for the expected reasons; typecheck clean
- [x] 2.4 Checkpoint with the PM on the Red tests (PM accepted the tests and design D3 on 2026-12-10)

## 3. Green

- [x] 3.1 Additive migration and schema fields
- [x] 3.2 Approval mode in the submission service, forward and refusal transitions, queue read, tracked statuses, detail fields
- [x] 3.3 Zod route contracts, app wiring, regenerated `openapi.json`
- [x] 3.4 Run the tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run the gates with `citi-verify-scope`
- [x] 5.2 Write ADR 0020 and `docs/changes/f08-finance-approval.md` with `citi-close-change`; update the indexes
- [x] 5.3 Review with `citi-review-change` and fix what belongs to this task
- [x] 5.4 Prepare the pull request into `develop` with `citi-prepare-pr`; commit, push, and open it after confirmation
