# Green evidence for task #43

F17 / US-017 on base `b1bce19`, Node.js 22. The HTTP tests ran against a fresh PostgreSQL 18 database with the repository's 16 migrations applied.

## Business time

```text
$ env TZ=UTC node_modules/.bin/vitest run src/modules/orders/finance-business-time.test.ts
 Test Files  1 passed (1)
      Tests  11 passed (11)
```

## HTTP integration

```text
$ env F08_TEST_DATABASE_URL=<temporary-local-postgres-url> HUSKY=0 pnpm_config_manage_package_manager_versions=false pnpm_config_verify_deps_before_run=false node_modules/.bin/vitest run --config vitest.integration.config.ts src/app/finance-approval.integration.test.ts
 Test Files  1 passed (1)
      Tests  24 passed (24)
```

The first database run passed 23 tests. Its remaining assertion exposed a shared fixture that retained a customer name changed by an earlier ERP refresh test. Resetting the fixture before each test made the suite independent of test order. The rerun used a separate empty database.

## Contract

- `pnpm openapi:generate` regenerated `openapi.json`.
- `pnpm openapi:check` exited 0.
- `openspec validate f17-manager-alerts --strict --no-interactive` reported `Change 'f17-manager-alerts' is valid`.
