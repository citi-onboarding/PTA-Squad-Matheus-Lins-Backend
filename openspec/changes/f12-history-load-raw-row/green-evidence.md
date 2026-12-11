# Green evidence - f12-history-load-raw-row

Date: 2026-12-09. Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`. Docker Desktop running.

## Production changes

- `prisma/schema.prisma` and migration
  `20261209140000_history_load_issue_raw_row`:
  `ALTER TABLE "HistoryLoadIssue" ADD COLUMN "rawRow" TEXT;` (additive).
  Generated client regenerated.
- `history-load.types.ts`: `LoadIssue.rawRow` and `withRawRows`, which adds
  the raw row of each PENDING or DISCARDED issue by row number.
- `history-load.service.ts`: applies `withRawRows` to the three plans before
  saving: the Clientes cells joined by ";", the Pedidos and `titulos.csv`
  `rawLine` the readers already build. The plans are unchanged.
- `history-load.repository.ts`: stores `rawRow` and updates it when it
  changes, so a second run fills it without new issues.
- `history-load.report.repository.ts`, `history-load.schemas.ts`: the issues
  list returns `rawRow`; `openapi.json` regenerated.

## Test updated because the table gained a column

`history-load.orders.repository.integration.test.ts` compares the stored issue
rows exactly; its two expected rows gained `rawRow: null` (that test saves a
plan directly, without the service).

## Same tests

```text
$ pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts
      Tests  20 passed (20)

$ pnpm exec vitest run --config vitest.integration.config.ts src/modules/history-load
      Tests  19 passed (19)        (first run: 1 failed, the exact-row test above)

$ pnpm exec vitest run src/modules/history-load
      Tests  283 passed (283)

$ pnpm exec tsc --noEmit -p tsconfig.json
(no output)

$ pnpm exec eslint src/modules/history-load src/app/history-load-report.integration.test.ts
(no output)

$ pnpm openapi:check
(no difference)
```

## Review corrections (citi-review-change, 2026-12-09)

- M2: the raw-row loop now covers `RECEIVABLES` too, and a new test clears
  `rawRow` of every issue, runs the load again and checks that every pending
  and discarded issue gets it back with the same ids (the production case: F11
  issues stored without it). Both cover behavior the code already had, so they
  passed on the first run; they are guards that were missing.

  ```text
  $ pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts
        Tests  21 passed (21)
  ```

- M1, B1: the "Safe match" texts now say that a customer-register link is kept
  in the register mapping (`EXACT_CODE` / `COMPANY_NAME`) without an issue, that
  a non-standard code in the orders sheet is read as a company name, that an
  order's customer code is taken as written (so an empty receivable customer can
  end `customer_not_in_erp`), and that "_" counts as a space.
- B2: rollback added to the change summary. B3: task 3.2 wording.
- Not changed: B4 (a blank line inside `titulos.csv` would leave a leading line
  break in the next raw line; pre-existing since F11, and the real file has no
  blank lines).
