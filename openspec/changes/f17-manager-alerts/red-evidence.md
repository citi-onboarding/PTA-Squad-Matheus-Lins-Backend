# Red evidence for task #43

F17 / US-017 on base `b1bce19`, Node.js 22. The integration test uses the
real app, PostgreSQL, and the existing task #34 test fixtures.

## Business time

```text
$ env TZ=UTC node_modules/.bin/vitest run src/modules/orders/finance-business-time.test.ts
AssertionError: expected undefined to be 86399999 // Object.is equality
AssertionError: expected undefined to be 86400000 // Object.is equality
AssertionError: expected undefined to be 86400001 // Object.is equality
 Test Files  1 failed (1)
      Tests  11 failed (11)
```

Exit 1. Assertions reach the expected values for weekday boundaries,
Friday through Monday, Saturday and Sunday forwards, multiple business
days, and the Recife/UTC date difference. The test loader returns an
absent result while the production function is missing.

## HTTP integration

```text
$ env HUSKY=0 npm_config_verify_deps_before_run=false node_modules/.bin/vitest run --config vitest.integration.config.ts src/app/finance-approval.integration.test.ts
 Test Files  1 failed (1)
      Tests  8 failed | 16 passed (24)
```

Exit 1. The eight added scenarios received 404 because the route is absent.
The expected responses were one 401, three 403 responses, and four 200
responses. The sixteen pre-existing finance approval tests passed.

## Specification and types

Strict OpenSpec validation succeeded for `f17-manager-alerts`.
`node_modules/.bin/tsc --noEmit` exited 0.
