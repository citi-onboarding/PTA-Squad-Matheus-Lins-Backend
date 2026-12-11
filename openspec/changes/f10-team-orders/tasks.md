## 1. SDD

- [x] 1.1 Fill in `docs/tasks/team-orders.md` with `citi-task-spec`
- [x] 1.2 Write the proposal, the `order-tracking` delta spec, the design, and these tasks with `openspec-propose`
- [x] 1.3 Run `openspec validate f10-team-orders --strict`

## 2. Red (`citi-tdd-cycle`)

- [x] 2.1 Developer writes the PostgreSQL repository tests: every order for the `all` scope, `sellerUserId` alone and combined, distinct sellers by name
- [x] 2.2 Developer writes the route tests: manager and finance list all, seller unchanged and filter ignored, 400 invalid `sellerUserId`, 403 admin, sellers list roles, finance detail and history read-only
- [x] 2.3 Run the narrow tests and confirm they fail for the expected reasons; typecheck clean
- [ ] 2.4 Checkpoint with the PM on the Red tests

## 3. Green

- [x] 3.1 Scope in the query, `sellerUserId` filter, sellers list in the repository and service
- [x] 3.2 Routes and Zod schemas (FINANCE on `GET /orders`, `GET /orders/sellers`), regenerated `openapi.json`
- [x] 3.3 Run the tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run the gates with `citi-verify-scope`
- [x] 5.2 Write `docs/changes/f10-team-orders.md` with `citi-close-change`, evaluate the ADR, update the index
- [x] 5.3 Review with `citi-review-change`
- [x] 5.4 Prepare the pull request into `develop` with `citi-prepare-pr`; commit, push, and open it after confirmation
