## 1. SDD

- [x] 1.1 Write the task `docs/tasks/history-load.md` and resolve every pending decision (F11, US-011, RN-09, RN-16, RN-17)
- [x] 1.2 Write proposal, `legacy-history` delta spec, design, and tasks
- [x] 1.3 Run `pnpm exec openspec validate f11-history-load --strict`

## 2. Red

- [x] 2.1 Add `exceljs` and `csv-parse` with exact versions (ADR 0010 written in consolidation)
- [x] 2.2 Developer writes unit tests for the parsers: every date, amount, installment, and status format of the first-read report, unreadable values, and customer codes (`C9999`, `c9999`, `C999`, empty, unreadable)
- [x] 2.3 Developer writes unit tests for the customer-register planner: exact code, company-name match, no single match, `Prospect` without ERP customer, legacy `ok`/`Prospect` status, repeated code with different values, blank and total rows, counts
- [x] 2.4 Developer writes unit tests for the legacy order index (code, company name, several customers, unknown order)
- [x] 2.5 Developer writes unit tests for the receivables planner, one per rule of design D5 and per spec scenario: exact and conflicting duplicates, `Estornado`, ERP wins before and after 2026-10-01, October not in ERP, `C004` match and mismatch, missing customer from the order, customer not in ERP, legacy order number only up to 2026-09-30, original row text, counts
- [x] 2.6 Developer writes reader tests on synthetic `.xlsx` and CSV files built in the test: header rows 3 and 4, missing file, unexpected columns, BOM, numeric cells as text
- [x] 2.7 Developer writes service tests with in-memory fakes: preflight failure writes nothing and records a FAILURE run, missing ERP sync stops before writing, customers before receivables, one SUCCESS run per file with counts, output without row contents
- [x] 2.8 Developer writes integration tests on Testcontainers Postgres: migration columns (base data model column lists updated), receivables written once, ERP receivable unchanged, idempotent second run (same counts, mappings, receivables, and issues), issues replaced per file, `SyncRun` counts, no customer changed
- [x] 2.9 Add stubs with the final signatures, and write the additive migration (`HistoryLoadIssue`, `LegacyCustomerMapping`, `Receivable.legacyOrderNumber` and `legacyRowText`, `SyncRun` counts) with the regenerated Prisma client, so the integration tests fail on assertions instead of missing tables (decided with the developer on 2026-12-02)
- [x] 2.10 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail for the expected reason

## 3. Green

- [x] 3.1 The additive migration was written in Red (task 2.9)
- [x] 3.2 Implement the parsers and the legacy order index
- [x] 3.3 Implement the customer-register and receivables planners
- [x] 3.4 Implement the readers
- [x] 3.5 Implement the repository (one transaction per file, batched writes, raised timeout)
- [x] 3.6 Implement the service, `scripts/load-history.ts`, and `pnpm load:history`
- [x] 3.7 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Real-data check

- [x] 5.1 On a disposable Postgres (port 55432), apply migrations, run `pnpm sync:erp`, then `pnpm load:history` twice with the files in `ml/data/raw/`
- [x] 5.2 Confirm per file that rows read = loaded + discarded + pending, that the second run gives the same counts, and compare the counts with the first-read report; save the output as evidence

## 6. Consolidation

- [x] 6.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and `pnpm test:container`
- [x] 6.2 Write ADR 0010 (history-load module, `exceljs` and `csv-parse`, load tables) and update the ADR index
- [x] 6.3 Write `docs/changes/f11-history-load.md` from the template, with the warning not to run the load on a shared database before the manager decides on unpaid legacy receivables, and update the index
- [x] 6.4 Review the change with `citi-review-change` and against the task text and acceptance criteria (six findings and two observations, fixed in section 7)
- [x] 6.5 Prepare the pull request with `citi-prepare-pr`

## 7. Review fixes (2026-12-02)

- [x] 7.1 SDD: update the `legacy-history` spec, design, and tasks with the review fixes (Zod on reader output, refuse during a running ERP sync, `ErpChangedError`, `Int` range and negative amounts as unreadable, total row only `TOTAL`, `erp_value_wins` naming its rows, header errors without content, generic command error) and run `pnpm exec openspec validate f11-history-load --strict`
- [x] 7.2 Red: developer writes planner tests: total row only `TOTAL`, non-blank row without code and name pending, `erp_value_wins` original value with the rows, number and amount outside the `Int` range, negative amount without `Estornado`
- [x] 7.3 Red: developer writes reader tests: a CSV whose first line is data (error with missing columns and the count of unexpected ones, no values), files byte-identical after reading (hash), rows validated by Zod
- [x] 7.4 Red: developer writes service tests (`erp-sync-running`, `ErpChangedError` becomes a FAILURE run and the `failed` outcome) and `formatOutcome` tests (counts only, failure naming the file, ERP sync missing or running)
- [x] 7.5 Red: developer writes integration tests: an ERP receivable for a planned number makes the save throw `ErpChangedError` and write nothing; orders and order items unchanged; end to end with synthetic files through readers, service, and repository, run twice with the same counts and data
- [x] 7.6 Run the narrowest commands and `pnpm test:integration`, and confirm the new tests fail for the expected reason
- [x] 7.7 Green: implement the fixes, `history-load.output.ts`, and the script's generic error
- [x] 7.8 Refactor without changing behavior; suites stay green
- [x] 7.9 Rerun the gates, then update `docs/changes/f11-history-load.md` and ADR 0010 (Zod and the sync lock)

## 8. Command error coverage (2026-12-02)

- [x] 8.1 Red: developer writes tests for `runHistoryLoad` (lines and exit code for each outcome; an unexpected error whose message carries row content prints only `history load failed`), so the "Unexpected error" scenario has an automated test
- [x] 8.2 Green: implement `runHistoryLoad` and make `scripts/load-history.ts` only print its result
- [x] 8.3 Refactor if needed (none was); run `pnpm vitest run src/modules/history-load`, `pnpm format:check`, and `pnpm verify`; update `docs/changes/f11-history-load.md`

## 9. Pull request review fixes (2026-12-02)

- [x] 9.1 SDD: duplicates compared by converted values; the receivable number alone is the conflict key (ADR 0002); `Estornado` rows out of the conflict groups; "ERP wins" before the conflict check; record the manager's credit decision (2026-12-02); run `pnpm exec openspec validate f11-history-load --strict`
- [x] 9.2 Red: planner tests for a duplicate written in other formats, the same number with another installment, a reversal of a receivable in the file, and an ERP number repeated with different values; run them and confirm they fail on assertions
- [x] 9.3 Green: implement the comparison by converted values and the new conflict key and rule order
- [x] 9.4 Refactor without changing behavior; rerun the gates and update `docs/changes/f11-history-load.md`
- [x] 9.5 Rerun `pnpm load:history` twice on the real files (disposable database) and update the counts in the change summary and the pull request
