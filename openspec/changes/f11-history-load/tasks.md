## 1. SDD

- [x] 1.1 Write the task `docs/tasks/history-load.md` and resolve every pending decision (F11, US-011, RN-09, RN-16, RN-17)
- [x] 1.2 Write proposal, `legacy-history` delta spec, design, and tasks
- [x] 1.3 Run `pnpm exec openspec validate f11-history-load --strict`

## 2. Red

- [ ] 2.1 Add `exceljs` and `csv-parse` with exact versions (ADR 0010 written in consolidation)
- [ ] 2.2 Developer writes unit tests for the parsers: every date, amount, installment, and status format of the first-read report, unreadable values, and customer codes (`C9999`, `c9999`, `C999`, empty, unreadable)
- [ ] 2.3 Developer writes unit tests for the customer-register planner: exact code, company-name match, no single match, `Prospect` without ERP customer, legacy `ok`/`Prospect` status, repeated code with different values, blank and total rows, counts
- [ ] 2.4 Developer writes unit tests for the legacy order index (code, company name, several customers, unknown order)
- [ ] 2.5 Developer writes unit tests for the receivables planner, one per rule of design D5 and per spec scenario: exact and conflicting duplicates, `Estornado`, ERP wins before and after 2026-10-01, October not in ERP, `C004` match and mismatch, missing customer from the order, customer not in ERP, legacy order number only up to 2026-09-30, original row text, counts
- [ ] 2.6 Developer writes reader tests on synthetic `.xlsx` and CSV files built in the test: header rows 3 and 4, missing file, unexpected columns, BOM, numeric cells as text
- [ ] 2.7 Developer writes service tests with in-memory fakes: preflight failure writes nothing and records a FAILURE run, missing ERP sync stops before writing, customers before receivables, one SUCCESS run per file with counts, output without row contents
- [ ] 2.8 Developer writes integration tests on Testcontainers Postgres: migration columns and constraints, receivables written once, ERP receivable unchanged, idempotent second run (same counts, mappings, receivables, and issues), issues replaced per file, `SyncRun` counts, no customer changed
- [ ] 2.9 Add stubs with the final signatures and the migration skeleton so the tests fail on assertions
- [ ] 2.10 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail for the expected reason

## 3. Green

- [ ] 3.1 Write the additive migration (`HistoryLoadIssue`, `LegacyCustomerMapping`, `Receivable.legacyOrderNumber` and `legacyRowText`, `SyncRun` counts) and regenerate the Prisma client
- [ ] 3.2 Implement the parsers and the legacy order index
- [ ] 3.3 Implement the customer-register and receivables planners
- [ ] 3.4 Implement the readers
- [ ] 3.5 Implement the repository (one transaction per file, batched writes, raised timeout)
- [ ] 3.6 Implement the service, `scripts/load-history.ts`, and `pnpm load:history`
- [ ] 3.7 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [ ] 4.1 Remove duplication and clarify names without changing behavior
- [ ] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Real-data check

- [ ] 5.1 On a disposable Postgres (port 55432), apply migrations, run `pnpm sync:erp`, then `pnpm load:history` twice with the files in `ml/data/raw/`
- [ ] 5.2 Confirm per file that rows read = loaded + discarded + pending, that the second run gives the same counts, and compare the counts with the first-read report; save the output as evidence

## 6. Consolidation

- [ ] 6.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and `pnpm test:container`
- [ ] 6.2 Write ADR 0010 (history-load module, `exceljs` and `csv-parse`, load tables) and update the ADR index
- [ ] 6.3 Write `docs/changes/f11-history-load.md` from the template, with the warning not to run the load on a shared database before the manager decides on unpaid legacy receivables, and update the index
- [ ] 6.4 Review the change with `citi-review-change` and against the task text and acceptance criteria
- [ ] 6.5 Prepare the pull request with `citi-prepare-pr`
