## 1. SDD

- [x] 1.1 Fill in the task template (`docs/tasks/churn-model.md`) and record
      the PM decisions of 2026-12-08.
- [x] 1.2 Write the proposal, delta spec, design and tasks.
- [x] 1.3 Validate the change in strict mode.
- [x] 1.4 Obtain explicit approval of the SDD and the Red plan.

## 2. Red

- [x] 2.1 Write the Python unit tests (synthetic data only) from the acceptance
      matrix: features at any reference, events and warnings, false alarms,
      cut-off choice, bands, reasons, the scoring week, the history threshold,
      the coverage refusal and the training split.
- [x] 2.2 Write the PostgreSQL integration tests: scoring with the role
      script's role, idempotency in the same week, a new week, refused
      coverage, skipped customers in the log, and privilege refusals.
- [x] 2.3 Write the Vitest tests for `ChurnScoringScheduler` and the
      environment variables.
- [x] 2.4 Run the narrowest tests first and record the commands and observed
      failures in [Red evidence](red-evidence.md).
- [x] 2.5 Review the Red evidence and obtain explicit Green approval.

- [ ] 2.6 PM checkpoint: Matheus Lins reviews the scenario tests and the
      [Red evidence](red-evidence.md) (official checklist item 6). Pending: the
      owner approved each TDD phase in the session, but the PM has not reviewed
      the tests yet.

## 3. Green

- [x] 3.1 Implement `ml/churn_model` (features at a reference, evaluation,
      training, bands, reasons, scoring, CLI) and `ml/sql/churn_scoring_role.sql`.
      Pin `scikit-learn` in `ml/requirements.txt`.
- [x] 3.2 Implement the scheduler module, the environment variables, and its
      start in `src/server.ts`.
- [x] 3.3 Add the `churn-scoring` Dockerfile stage, copy it into the runtime,
      and extend the container smoke test.
- [x] 3.4 Rerun the same tests and record [Green evidence](green-evidence.md).
- [x] 3.5 Review the Green evidence and obtain explicit Refactor approval.

## 4. Refactor

- [x] 4.1 Review the separation between training, evaluation and scoring and
      the Python 3.11 compatibility. Rerun the tests.

## 5. Training on the real history

- [x] 5.1 In a disposable local database (Docker): apply the migrations, load
      the history from the ignored `ml/data/raw/` files, and run a clean ERP
      receivable sync.
- [x] 5.2 Train, validate and commit `ml/churn_model/model.json`. Write
      `docs/data/churn-model-validation.md` with aggregates only. It opens with
      a short explanation in Portuguese for the homologation (PM decision of
      2026-12-08): how the count was made (per event, up to 30 days before),
      why the 60-day rule shows at most 29 days of warning, and what the
      precision is and why it is there.
- [x] 5.3 Run the scoring with the role on that database and check the rows,
      the skipped customers and a second run in the same week.

## 6. Consolidation

- [x] 6.1 Write ADR 0018 (where the weekly scoring runs and how it is
      scheduled), with status `proposed` until the PM confirms it with the team,
      and update `ml/README.md`.
- [x] 6.2 Run citi-verify-scope: Python tests, `pnpm format:check`,
      `pnpm verify`, `pnpm test:coverage`, integration, `pnpm build`,
      `pnpm test:container`, and strict OpenSpec validation.
- [x] 6.3 Run citi-close-change: `docs/changes/f26-churn-model.md`, the ADR
      decision, and the indexes. The change document records the way of
      counting (per event, the 29-day rule warning, false alarms) as the PM
      decision of 2026-12-08, and where the scoring runs as the PM proposal
      with its confirmation status.
- [x] 6.4 Run citi-review-change in a separate agent and resolve the findings.
- [x] 6.5 Run citi-prepare-pr. Commit, push and open the PR only with explicit
      confirmation. PR #31; `main` merged on 2026-12-09, ADR renumbered to
      0018 because 0017 was taken by the administrative accounts change.
- [ ] 6.6 After merge, obtain explicit archive confirmation, archive the change,
      mark it shipped and update the indexes.

## 7. Acceptance matrix

| Criterion                                 | Python unit tests                                            | Integration                                     |
| ----------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| AC1 Validation after training             | Training rows' horizon before validation; Sunday grid        | `train` command: no rows, no event, beyond sync |
| AC2 Events and warning vs the rule        | Found at T−35, late at T−21, return at day 89, rule 29 days  | Not applicable                                  |
| AC3 False alarms                          | Purchase at day 70, reaching 90, flag-everyone base rate     | Not applicable                                  |
| AC4 Band, reason, date for active clients | Band boundaries, reasons, missing variable, Monday in Recife | Rows for ACTIVE only, with role                 |
| AC5 Without enough history                | 30-day-old customer and customer without purchase            | Log names the skipped codes                     |
| AC6 No duplicates in the same instant     | Same week gives the same `calculatedAt`                      | Second run adds nothing; earlier rows unchanged |
| AC7 Weekly schedule                       | Vitest: disabled, failure, next run after 6 h, no overlap    | New week adds rows                              |

## 8. Homologation adjustments (2026-12-08)

The first training on the real history (task 5.2, report not yet written) found
0 of 9 events 30 days ahead and reasons that read against their band. The
owner approved both adjustments on 2026-12-08.

- [x] 8.1 Update the spec and the design: direction filter for the main reason
      and the candidate cut-off table in the report.
- [x] 8.2 Red: the three new reason scenarios and the cut-off table; the
      existing reason tests pass the value's direction.
- [x] 8.3 Green: the filter in `reasons.py` and `model.py`, the table in
      `training.py`.
- [x] 8.4 Refactor and rerun the tests.
- [x] 8.5 Retrain on the real history and rerun the weekly scoring (Docker).

## 9. Review corrections (citi-review-change, 2026-12-08)

- [x] 9.1 Restore the line continuations of the Dockerfile and `ml/README.md`.
- [x] 9.2 Update the spec (the training coverage limit; the goal with
      precision) and the ADR log text.
- [x] 9.3 Red: the PostgreSQL fixture checks its target and cleans up; the
      `train` command refuses no rows, no event and coverage beyond the sync
      without writing files; the API log carries the skipped codes.
- [x] 9.4 Green.
- [x] 9.5 Refactor, rerun the affected gates, update the evidence and the
      change document.

## Official checklist (task #25)

| Item                                                                                              | Status                                                                                     |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1. Fill in the task template and open the OpenSpec change                                         | Done: `docs/tasks/churn-model.md`, tasks 1.1–1.4                                           |
| 2. Train the model on the #13 feature dataset                                                     | Done: tasks 3.1, 5.2, 8.5; revised in 10.5 and 11.4 (ADR 0019)                             |
| 3. Validate on a later period against the 60-day rule (per event, warning, precision); the report | Done: `docs/data/churn-model-validation.md`, tasks 5.2, 8.5, 10.5, 11.5                    |
| 4. Bands and the main reason in Portuguese                                                        | Done: tasks 3.1, 8.3, 10.4, 11.3                                                           |
| 5. Weekly risk in `ChurnRisk`, the schedule, ADR 0018                                             | Done: tasks 3.2, 3.3, 5.3, 6.1 (ADR proposed until the PM confirms where the scoring runs) |
| 6. Tests from the scenarios (Red) and the PM checkpoint                                           | Tests done (2.1–2.4, 8.2, 9.3); PM checkpoint pending (2.6)                                |
| 7. Summary in `docs/changes` and the PR with green CI                                             | Summary done (6.3); PR #31 open (6.5); CI runs on the PR                                   |
| 8. After merge: archive, `docs/changes` shipped, indexes                                          | Pending the merge (6.6)                                                                    |

## 10. Manager correction: early rule with payment delay (2026-12-09)

Manager's analysis of 2026-12-09; decision in ADR 0019.

- [x] 10.1 Reproduce the first #25 result (9 events, 0 found) on a disposable
      database loaded with the same counts.
- [x] 10.2 Update the spec and the design: recent payment delay, the bands of
      the early rule, the reasons, and the report contents.
- [x] 10.3 Red: tests for the delay, the bands, the reasons, the lost customer,
      the 1- and 2-day cut-offs and the all-variable models; 25 failed for the
      missing code, 20 existing passed.
- [x] 10.4 Green: `features.py`, `model.py`, `reasons.py`, `baselines.py`,
      `training.py`, `scoring.py` and `--delay-cutoff`; 47 passed.
- [x] 10.5 Retrain on the #25 period, commit `model.json`
      (`churn-delay-2026-12-09`), rewrite the validation report and rerun the
      weekly scoring twice (Docker).
- [x] 10.6 Write ADR 0019 and update `docs/changes/f26-churn-model.md` and
      `ml/README.md`.
- [x] 10.7 Run the gates and review the change (delay-only version).

## 11. Combined signals to meet the goal (2026-12-09)

The delay alone found 5 of 9 (56%). Owner decision of 2026-12-09: use the
combination chosen on training, which meets the goal (ADR 0019).

- [x] 11.1 Update the spec: overdue open title, the three HIGH signals, the
      extended training Sundays with both halves, the HIGH reasons and the
      delay-only proposal in the report.
- [x] 11.2 Red: 27 tests failed for the missing code, 36 passed.
- [x] 11.3 Green: `features.py`, `model.py`, `reasons.py`, `training.py`,
      `scoring.py`; 160 passed, 7 skipped; the 4 PostgreSQL tests passed.
- [x] 11.4 Retrain on the #25 period (Docker), commit `model.json`
      (`churn-signals-2026-12-09`): 7 of 9 (78%) at 28.6% precision against
      24.4% for the rule.
- [x] 11.5 Rewrite ADR 0019 and the validation report; update the design,
      `docs/changes/f26-churn-model.md` and `ml/README.md`.
- [x] 11.6 Review the change and update the PR with explicit confirmation.
      Reviewed by the PM on 2026-12-09; `main` merged again (docs index
      conflict only).

## 12. PM validation (2026-12-10)

- [x] 12.1 Record the PM validation: the deviation from the task text (the
      early rule instead of cut-offs chosen on validation and the #13
      variables) and the goal as met, tie with the weekly rule included. ADR
      0019 accepted.
- [x] 12.2 State in the spec, the design, ADR 0019, `ml/README.md`, the
      validation report and the change summary that the combination is fixed
      in the code and `train` does not search it again; record the search in
      `train` as debt.
