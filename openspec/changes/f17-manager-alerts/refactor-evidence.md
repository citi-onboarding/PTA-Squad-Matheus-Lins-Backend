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
