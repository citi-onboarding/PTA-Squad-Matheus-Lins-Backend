# Full integration and develop baseline

Full suite on the F25 branch: `pnpm test:integration` (exit 1).

```text
     × deploys the Order model with its field types and nullability 68ms
     × deploys the OrderStatus enum 4ms
     × restricts deletion on every order foreign key (RN-12) 9ms
     × stores a new order with its defaults 194ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  1 failed | 26 passed | 1 skipped (28)
      Tests  4 failed | 422 passed | 11 skipped (437)
```

Baseline at clean `origin/develop` (`328be794559f81faa42b9a4944629cd588cc4ee1`): `pnpm test:integration src/shared/database/order-model.integration.test.ts` (exit 1).

```text
     × deploys the Order model with its field types and nullability 127ms
     × deploys the OrderStatus enum 7ms
     × restricts deletion on every order foreign key (RN-12) 13ms
     × stores a new order with its defaults 248ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  1 failed (1)
      Tests  4 failed | 21 passed (25)
```

The same four F05 test assertions failed in both runs. F25 does not change the order model, migrations, or its tests. The [focused order PDF integration suite](green-integration.txt) passed all 24 tests.
