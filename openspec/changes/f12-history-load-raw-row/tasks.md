## 1. SDD

- [x] 1.1 Fill in the task template (`docs/tasks/history-load-raw-row.md`).
- [x] 1.2 Write the proposal, delta spec and tasks.
- [x] 1.3 Validate the change in strict mode.
- [x] 1.4 Obtain explicit approval of the SDD and the Red plan.

## 2. Red

- [x] 2.1 Keep the plan unit tests unchanged: `rawRow` is attached where the
      service saves each plan, so the integration block below covers it end to
      end (route: `rawRow` returned, null when absent).
- [x] 2.2 Write the integration test with the #32 sample load: the three files
      keep `rawRow`, and a second run gives the same counts and no duplicate.
- [x] 2.3 Run the narrowest tests and record [Red evidence](red-evidence.md).
- [x] 2.4 Obtain explicit Green approval.
- [ ] 2.5 PM checkpoint: Matheus Lins reviews the scenario tests.

## 3. Green

- [x] 3.1 Add the column and the migration.
- [x] 3.2 Attach `rawRow` in the service (`withRawRows`) for the three files,
      store it, return it in the route;
      regenerate the OpenAPI document.
- [x] 3.3 Rerun the same tests and record [Green evidence](green-evidence.md).
- [x] 3.4 Obtain explicit Refactor approval.

## 4. Refactor

- [x] 4.1 Review and rerun; record [Refactor evidence](refactor-evidence.md).

## 5. Consolidation

- [x] 5.1 Write the "Safe match" section and `docs/data/safe-match-rules.pt-BR.md`.
- [x] 5.2 Run `pnpm load:history` locally twice and compare the report.
- [x] 5.3 Run citi-verify-scope.
- [x] 5.4 Run citi-close-change and citi-review-change.
- [ ] 5.5 Run citi-prepare-pr; open the PR against `develop` only with explicit
      confirmation; watch CI.
- [ ] 5.6 At the merge to `main`: `db:migrate:deploy` and `pnpm load:history`
      in the published environment (task owner or manager), then
      `/health/live`.
- [ ] 5.7 After merge, obtain explicit archive confirmation and archive.
