# F22 contract notices — Green evidence

Run on 2026-12-09 (Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`, Docker 29.9.2).

## Implementation

- **`prisma/schema.prisma`:** the `ContractNoticeHandling` model, with the
  relations from `Contract` and `User`.
- **Migration `20261209120000_contract_notice_handling`:** the table, the
  unique (`contractId`, `noticeDeadline`) key, and foreign keys that restrict
  delete. The migration only adds.
- **`contract-notices.repository.ts`:**
  - `listCandidates` and `findCandidate` return each contract with its handled
    deadlines;
  - `recordHandling` returns `already-handled` on the unique-key violation
    (`P2002`).
- **`contract-notices.service.ts`:**
  - the queue uses `noticeDeadline`, `contractStatus` and `recifeToday` from
    #21;
  - the handling order is 404, then 409 outside the queue, then 409 already
    handled.
- **`contract-notices.schemas.ts`:**
  - the params, the body (trimmed note of at most 500 characters, blank as
    null) and the responses;
  - the two OpenAPI paths.

  `contracts.schemas.ts` now exports `INT_MAX`, `calendarDate`, `problem` and
  `security` for reuse.

- **`contract-notices.routes.ts`:** the manager-only router, with the rule
  problems mapped to 404/409.
- **`create-app.ts`:** the router is mounted at `/contract-notices`, with the
  `contractNoticeRepository` override for tests.
- **`openapi.json`:** regenerated, with only added lines.
- **Lint correction:** `@typescript-eslint/prefer-nullish-coalescing` refused
  `note ? note : null`. The explicit
  `note === undefined || note === "" ? null : note` keeps the blank-to-null
  behavior, which `??` would not.

## Commands and results

| Command                                                                                                                                         | Result                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `pnpm exec vitest run src/app/contract-notices.test.ts`                                                                                         | `Tests 25 passed (25)`                                  |
| `pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-notices.integration.test.ts`                                       | `Tests 6 passed (6)`                                    |
| `pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-notices.integration.test.ts src/app/contracts.integration.test.ts` | `Tests 13 passed (13)` (#21 integration unchanged)      |
| `pnpm exec vitest run --maxWorkers=2 --exclude '**/*.integration.test.ts'`                                                                      | `Test Files 55 passed (55)`, `Tests 1190 passed (1190)` |
| `pnpm test:architecture`                                                                                                                        | `Tests 3 passed (3)`                                    |
| `pnpm typecheck`, `pnpm lint`, `pnpm openapi:check`                                                                                             | exit 0                                                  |

## Review corrections (task 7.3)

- **`contract-notices.schemas.ts`:** the body is the plain object
  `{ note? }`. **`contract-notices.routes.ts`** reads an absent body as `{}`.
  **`openapi.json`** now publishes `HandleContractNoticeBody` as
  `"type": "object"`.
- **The JSON `null` body:** the 500 comes from the shared problem handler,
  which answers every body-parser error with 500 on every route. That is
  outside this change and reported to the team. The runtime test for it was
  removed and the scenario now covers only the published contract.

| Command                                                                                                   | Result                 |
| --------------------------------------------------------------------------------------------------------- | ---------------------- |
| `pnpm exec vitest run src/app/contract-notices.test.ts`                                                   | `Tests 26 passed (26)` |
| `pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-notices.integration.test.ts` | `Tests 6 passed (6)`   |
| `pnpm typecheck`, `pnpm lint`, `pnpm openapi:check`, `npx prettier --check .`                             | exit 0                 |
