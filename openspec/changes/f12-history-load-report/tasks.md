## 1. SDD

- [x] 1.1 Fill in `docs/tasks/history-load-report.md` and record the task owner's decision
- [x] 1.2 Write the proposal, the `legacy-history` delta spec, the design, and these tasks
- [x] 1.3 Run `openspec validate f12-history-load-report --strict`

## 2. Red

- [x] 2.1 Developer writes the unit tests for the reason labels, the grouping, and the ordering
- [x] 2.2 Developer writes the HTTP tests against PostgreSQL with a small sample load of the three files (access, report, issues, filters, pages, no load)
- [x] 2.3 Run the tests and confirm they fail for the expected reasons; `pnpm exec tsc --noEmit` clean
- [ ] 2.4 Checkpoint with the PM on the Red tests

## 3. Green

- [x] 3.1 Reason table, report and issue reads, routes, schemas, and OpenAPI
- [x] 3.2 Run the new tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`
- [x] 5.2 Write `docs/changes/f12-history-load-report.md`, evaluate the ADR, update the indexes
- [x] 5.3 Review with `citi-review-change` and fix what belongs to this task
- [x] 5.4 Prepare the pull request with `citi-prepare-pr`; commit, push, and open it after confirmation

## 6. Review fixes

- [x] 6.1 Update the spec (secondary order, unknown reason, 400 with `errors`); run `openspec validate --strict`
- [x] 6.2 Red: tests for the 400 `errors` contract, the full "Problems by kind" scenario, the 403 body, and the filtered order
- [x] 6.3 Green: document `errors` in the problem schema; regenerate `openapi.json`
- [x] 6.4 Rerun the gates with `citi-verify-scope`; update the change document with `citi-close-change`
- [x] 6.5 Fix the ADR column of the changes index (ADR-0010)
