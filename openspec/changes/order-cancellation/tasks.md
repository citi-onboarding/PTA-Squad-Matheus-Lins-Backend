## 1. SDD

- [x] 1.1 Fill in `docs/tasks/order-cancellation.md` with `citi-task-spec`
- [x] 1.2 Write the proposal, the `order-cancellation` and `order-tracking` delta specs, the design, and these tasks with `openspec-propose`
- [x] 1.3 Run `openspec validate order-cancellation --strict`

## 2. Red (`citi-tdd-cycle`)

- [x] 2.1 Developer writes the PostgreSQL integration tests: cancel with and without reason, 400, 403, 404, 409, new draft after cancelling, item change and send of a cancelled order, listing filter
- [x] 2.2 Run the narrow tests and confirm they fail for the expected reasons; typecheck clean
- [ ] 2.3 Checkpoint with the PM on the Red tests

## 3. Green

- [x] 3.1 Enum migration and generated client
- [x] 3.2 `OrderDraftService.cancel`, the route with its Zod contract, `CANCELLED` in the tracked statuses, regenerated `openapi.json`
- [x] 3.3 Run the tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run the gates with `citi-verify-scope`
- [x] 5.2 Write `docs/changes/order-cancellation.md` with `citi-close-change`, evaluate the ADR, update the index
- [x] 5.3 Review with `citi-review-change`
- [x] 5.4 Prepare the pull request with `citi-prepare-pr` (base `feat/f08-finance-approval`, retargeted to `develop` when #38 merged on 2026-12-10); commit, push, and open it after confirmation
