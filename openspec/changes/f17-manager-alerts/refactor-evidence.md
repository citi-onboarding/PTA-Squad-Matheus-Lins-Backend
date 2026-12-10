# Refactor evidence for task #43

The test now imports the Recife calendar function directly. The finance integration suite resets and asserts the customer fixture using a shared name constant.

```text
$ env TZ=UTC node_modules/.bin/vitest run src/modules/orders/finance-business-time.test.ts
 Test Files  1 passed (1)
      Tests  11 passed (11)

$ env F08_TEST_DATABASE_URL=<temporary-local-postgres-url> HUSKY=0 pnpm_config_manage_package_manager_versions=false pnpm_config_verify_deps_before_run=false node_modules/.bin/vitest run --config vitest.integration.config.ts src/app/finance-approval.integration.test.ts
 Test Files  1 passed (1)
      Tests  24 passed (24)
```

## Consolidation checks

| Command                 | Result                                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | All matched files use Prettier code style.                                                                                                                     |
| `pnpm verify`           | 1,251 tests and three architecture tests passed. Strict OpenSpec validation passed all 34 items. Typecheck, lint, generated OpenAPI and skill checks exited 0. |
| `pnpm test:coverage`    | 1,251 tests passed. Statements 96.85%, branches 93.33%, functions 97.72%, lines 96.92%.                                                                        |
| `pnpm build`            | Typecheck and TypeScript build exited 0.                                                                                                                       |
| `pnpm test:integration` | 411 passed, 11 skipped, three failed. The failures are in the deployed order-model schema expectations.                                                        |

The same three assertions fail at develop `b1bce19` with a fresh PostgreSQL database (22 other tests pass in that file). The expected column list, restricted foreign keys and new-order defaults predate the finance approval migration. This change leaves that migration and those expectations untouched. Its focused finance integration suite passes all 24 tests.
