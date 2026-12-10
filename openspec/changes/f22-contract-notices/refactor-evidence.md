# F22 contract notices — Refactor evidence

Run on 2026-12-09. Observable behavior unchanged.

## Changes

- **`contracts.repository.ts`** exports `toDateColumn`, `fromDateColumn` and
  `prismaErrorCode`. `contract-notices.repository.ts` uses them instead of its
  own copies of the date conversion and the `P2002` check.
- **`contracts.service.ts`** exports `compare`, and
  `contract-notices.service.ts` uses it instead of a copy.
- **`design.md` D2** now says what the service calls: `noticeDeadline`,
  `contractStatus` and `recifeToday` directly, not `withNotice`, plus the
  shared helpers.

## Commands and results

| Command                                                                                                                                         | Result                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `pnpm exec vitest run src/app/contract-notices.test.ts src/app/contracts.test.ts`                                                               | `Tests 82 passed (82)`                   |
| `pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-notices.integration.test.ts src/app/contracts.integration.test.ts` | `Tests 13 passed (13)`                   |
| `pnpm exec vitest run --maxWorkers=2 --exclude '**/*.integration.test.ts'`                                                                      | `Tests 1190 passed (1190)`               |
| `pnpm test:architecture`                                                                                                                        | `Tests 3 passed (3)`                     |
| `pnpm typecheck`, `pnpm lint`, `pnpm openapi:check`                                                                                             | exit 0                                   |
| `openspec validate f22-contract-notices --strict`                                                                                               | `Change 'f22-contract-notices' is valid` |
