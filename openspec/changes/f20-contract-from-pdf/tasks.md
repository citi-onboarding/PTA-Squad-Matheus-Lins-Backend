## 1. SDD

- [x] 1.1 Fill in `docs/tasks/contract-from-pdf.md` and record the task owner's decisions
- [x] 1.2 Write the proposal, the `document-triage` delta spec, the design, and these tasks
- [x] 1.3 Run `openspec validate f20-contract-from-pdf --strict`

## 2. Red

- [x] 2.1 Developer writes the unit tests for the date functions (words, digits, impossible dates, month ends, leap years) in `contract-dates.test.ts`
- [x] 2.2 Developer writes the unit tests for the proposal (term in months, amendments, volume, review marks, limits of `POST /contracts`) in `contract-proposal.test.ts`
- [x] 2.3 Developer writes the HTTP tests against PostgreSQL in `src/app/contract-from-pdf.integration.test.ts`, with answers derived from a recorded response
- [x] 2.4 Run the tests and confirm they fail for the expected reasons; `pnpm exec tsc --noEmit` clean
- [x] 2.5 Checkpoint with the PM on the Red tests (in the PR review on 2026-12-08; the PM accepted the three task-owner decisions)

## 3. Green

- [x] 3.1 Contract answer schema and instruction; the contract extraction call (design D1, D2)
- [x] 3.2 Date functions and the proposal builder (design D3 to D6)
- [x] 3.3 `contractProposal` on `GET /documents/:id`, schemas, and OpenAPI
- [x] 3.4 Run the new tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`
- [x] 5.2 Manual test with the real key on a fictional contract, within US$ 0.50, with confirmation
- [x] 5.3 Write `docs/changes/f20-contract-from-pdf.md`, evaluate the ADR, update the indexes
- [x] 5.4 Review with `citi-review-change` and fix what belongs to this task
- [x] 5.5 Prepare the pull request with `citi-prepare-pr`; commit, push, and open it after confirmation
- [x] 5.6 PM review fixes, tests first: volume with a multiplier in words, the Portuguese "no" in the renewal, the excerpt of an unreadable value, and the `OTHER` scenario
