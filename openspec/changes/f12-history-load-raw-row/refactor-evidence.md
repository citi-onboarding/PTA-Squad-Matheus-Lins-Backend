# Refactor evidence - f12-history-load-raw-row

Date: 2026-12-09. No production or test change.

## Review

- `withRawRows` lives in `history-load.types.ts` next to the issue helpers and
  is applied once per file in the service; the plans and their unit tests stay
  unchanged.
- `rawRow` reaches no log: the service logs only each file's counts, as
  before.
- No duplicated code to extract; kept as is.

## Same tests

```text
$ pnpm exec vitest run src/modules/history-load
      Tests  283 passed (283)

$ pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts
      Tests  20 passed (20)
```
