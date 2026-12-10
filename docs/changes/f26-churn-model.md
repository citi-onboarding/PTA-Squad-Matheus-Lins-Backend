---
change_id: f26-churn-model
date: 2026-12-08
status: in-progress
owners: [thiagoac07]
tags: [F26, US-026, RN-18, RN-20, data, churn, sprint-3]
related_adrs: [ADR-0001, ADR-0006, ADR-0012, ADR-0018, ADR-0019]
openspec_change: openspec/changes/f26-churn-model/
---

# Train and validate the churn model and record the weekly risk

## Objective

Train the churn model on the #13 dataset and validate it on a later period
against the rule "more than 60 days without buying". Then record every week,
for each active customer, the risk band, the main reason and the calculation
date in `ChurnRisk` (task #25, US-026).

## Change made

- **`ml/churn_model` (new):**
  - an early rule on days without buying with three signals, the recent
    payment delay, an overdue open title and the usual purchase interval (ADR
    0019, manager correction and owner decision of 2026-12-09), with band
    probabilities learned on
    the training Sundays, exported to `ml/churn_model/model.json` and applied
    in plain Python;
  - validation on the Sundays of the validation period, with the manager's
    delay-only proposal at 1 and 2 days and two all-variable models (logistic regression, gradient boosting) as
    comparisons;
  - Portuguese reasons, and the commands `train` and `score`.
- **`ml/churn_features` (#13):** the trailing windows start on any day, and the
  purchase merge and the URL normalisation have their own functions. No
  definition changed; the #13 tests pass unchanged.
- **`ml/sql/churn_scoring_role.sql`:** an idempotent role, `churn_scoring`,
  that reads four tables and only inserts into `ChurnRisk`.
- **`src/modules/churn-scoring/`:** the scheduler and the runner that start
  `python -m churn_model score` inside the API. `src/server.ts` starts and
  stops the scheduler; `CHURN_DATABASE_URL` and `CHURN_PYTHON` are in
  `env.ts` and `.env.example`.
- **`Dockerfile`:** a `churn-scoring` stage with Debian's Python and only
  `psycopg2-binary`. The runtime copies the venv and the two packages, and the
  container smoke test runs the command inside the image. `.dockerignore`
  keeps `ml/data` and `ml/.venv` out of the build context.
- **Documentation:** the validation report `docs/data/churn-model-validation.md`,
  ADR 0018, ADR 0019, the `ml/README.md` sections, and `scikit-learn==1.9.1` in
  `ml/requirements.txt` (training only).
- **Implementation detail.** Rows are inserted one by one under savepoints, and
  a unique violation skips the row. `ON CONFLICT DO NOTHING` needs `SELECT` on
  the conflict columns, which the scoring role must not have.

### Decisions recorded with this change

- **How the goal is counted: PM decision of 2026-12-08.**
  - Per churn event: a customer reaches 90 days without buying at day T, and
    the model finds the event when it flagged the customer HIGH at T−30 or
    earlier.
  - The 60-day rule enters the same events with the warning it really gives,
    at most 29 days, because it only fires on day 61.
  - For both, the report shows how many of the flagged customers really went
    90 days without buying (precision). Without it, flagging everyone would
    score 100%.
  - This is an internal decision: the PRD says what to measure, not how to
    count it. The report opens with this explanation in Portuguese for the
    homologation.
- **Where the weekly scoring runs: PM proposal of 2026-12-08, to be confirmed
  with the team.** Python in the API image, started by the API scheduler of
  the ADR 0006 pattern. Recorded in ADR 0018 with status `proposed`.
- **ADR number: PM.** 0018: 0016 was used by #18, and 0017 was taken by the
  administrative accounts change (#28), merged first. ADR 0019 records the
  model revision of 2026-12-09, so #34 takes the next free number.
- **Model revised: manager correction of 2026-12-09 (ADR 0019).** The early
  rule with payment delay replaces the logistic regression. The 2-day cut-off
  is a team choice, the 1-day cut-off is reported next to it, and the task's
  "cut-offs chosen on validation" gives way to the correction. The homologation
  adjustments below applied to the first version.
- **Combined signals: owner decision of 2026-12-09.** The delay alone found 5
  of 9 (56%) and missed the goal. The overdue open title and the 5 times the
  usual interval were chosen on the training Sundays only, by stability in
  both training halves, and meet the goal.
- **Deviation from the task text and the goal accepted: PM validation of
  2026-12-10.** The early rule replaces "cut-offs chosen on validation" and the
  model built on the #13 variables. The goal counts as met, including the tie
  with the rule counted on the same Sundays.
- **Combination fixed in the code: PM decision of 2026-12-10.** The search
  over the 11 combinations ran once, outside `train`. The code fixes its
  result, `train` only recomputes the band probabilities, and the spec says
  so. Debt: make `train` search the combinations and write their table to
  the report, before the first retraining.
- **Homologation adjustments: owner decision of 2026-12-08, after the first
  training on the real history.**
  - A variable explains a band only when its value reads in the band's
    direction.
  - The report lists every candidate high cut-off with its cost in precision.

## Resulting behavior

- **Training:**
  - measures on every Sunday before the validation month, seeing nothing from
    it onward, and on each half of them; evaluates at every Sunday from the
    first day of the validation month;
  - refuses coverage without a validation event;
  - writes the model and an aggregate report.
- **Report contents:**
  - events found 30 days ahead, events flagged before T and the median
    warning, for the model and for the rule (29 days);
  - flags and correct flags (precision) for both;
  - alerts per week, the rule also counted on the same Sundays, HIGH and
    MEDIUM together, the delay-only proposal at 1 and 2 days, both halves of
    training and of validation, and the two all-variable models.
- **Bands:** HIGH with 54 days or more without buying and a recent delay above
  2 days, an overdue open title, or above 5 times the usual interval; MEDIUM with 54 days or more otherwise; LOW below 54 days; a customer
  already 90 days without buying stays HIGH with probability 1.
- **Reason:** the days without buying with the signal that made it HIGH (delay,
  overdue title or usual interval), the usual
  purchase interval (MEDIUM and LOW), or the 90-day limit passed (lost).
- **Weekly scoring:**
  - one row per ACTIVE customer whose first purchase is at least 90 days old,
    with `calculatedAt` on Monday 00:00 in Recife;
  - other ACTIVE customers are logged as skipped, with no row;
  - BLOCKED and INACTIVE customers get no row;
  - a second run in the same week writes nothing;
  - an unsynchronized week is refused.
- **Schedule:** with `CHURN_DATABASE_URL`, the API runs the command at start
  and 6 hours after each run ends. Without it, the schedule logs that it is
  disabled. A failure is logged without secrets and never stops the API.
- **Real history, 2026-12-09: the goal was met.**
  - The model found 7 of 9 events 30 days ahead (78%; goal 70%), with 28.6%
    precision against 24.4% for the rule as counted by the PM, which finds
    none. Counted on the same Sundays, the rule also has 28.6%: a tie.
  - The delay alone finds 5 of 9 (56%) at 34.8%; at 1 day, 6 of 9 (67%) at
    29.0%.
  - The first version (logistic regression, 2026-12-08) found 0 of 9 at 13.8%.

  Scoring the week of 2026-12-07 with this model gives 103 rows (9 HIGH, 1
  MEDIUM, 93 LOW). With the delay-only version, the first weekly run wrote 103
  rows and a second run wrote none.

## Impact

- **API:** no route or OpenAPI change. A second in-process scheduler, off by
  default.
- **Environment:** `CHURN_DATABASE_URL` (optional; it turns the scoring on) and
  `CHURN_PYTHON` (default `python3`; the image sets its venv).
- **Database:** no migration. An operations step runs
  `ml/sql/churn_scoring_role.sql` and sets the role password. `ChurnRisk`
  keeps the ADR 0012 contract, and `local-sample` stays the seed's version.
- **Delivery:** the runtime image grows by Debian's Python and the database
  driver. The new smoke image measured 989 MB, against 881 MB for the local API
  image built 5 days earlier from older code. That difference is an upper
  bound of the Python cost, not an exact measure.
- **Screens (#26, #27):** they read the new rows as they read the sample rows,
  with no code change.
- **Risk:** the model's numbers rest on 9 events, and the 2-day cut-off is a
  team choice that training does not decide (see the report's limitations).

## Validations executed

Run on 2026-12-08 (Windows; Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`; Python 3.12.10; Docker
PostgreSQL 17).

| Command                                                                                                 | Result                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                                     | `All matched files use Prettier code style!`                                                                                                 |
| `pnpm verify`                                                                                           | exit 0; `Tests 1097 passed (1097)`; architecture `3 passed`; `Totals: 26 passed, 0 failed (26 items)`; OpenAPI check and skills check passed |
| `pnpm exec vitest run --coverage --exclude '**/*.integration.test.ts' --maxWorkers=2`                   | exit 0; `Tests 1096 passed`; all files 96.84% lines                                                                                          |
| `pnpm build`                                                                                            | exit 0                                                                                                                                       |
| `pnpm test:integration`                                                                                 | exit 0; `Test Files 21 passed \| 1 skipped (22)`, `Tests 296 passed \| 11 skipped (307)`                                                     |
| `pnpm test:container`                                                                                   | exit 0 (run again after the review corrections); `score --help` printed inside the image; `Production container smoke test passed.`          |
| `python -m pytest -q` (in `ml/`)                                                                        | `137 passed, 7 skipped`                                                                                                                      |
| `F26_TEST_DATABASE_URL=…/f26_churn_test python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `4 passed`                                                                                                                                   |
| `python -m pytest -q --noconftest tests/churn/test_churn_model.py` in `python:3.11-slim-bookworm`       | `Python 3.11.18`, `33 passed` (before the homologation adjustments)                                                                          |
| `openspec validate f26-churn-model --strict`                                                            | `Change 'f26-churn-model' is valid`                                                                                                          |

Rerun on 2026-12-09 after the manager correction (ADR 0019):

| Command                                                                                                 | Result                                                                                  |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `python -m pytest -q tests/churn/test_churn_model.py` before the code (Red)                             | `25 failed, 20 passed`: the new tests failed for the missing code                       |
| `python -m pytest -q` (in `ml/`)                                                                        | `144 passed, 7 skipped`                                                                 |
| `F26_TEST_DATABASE_URL=…/f26_churn_test python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `4 passed`                                                                              |
| `pnpm format:check`                                                                                     | `All matched files use Prettier code style!`                                            |
| `pnpm verify`                                                                                           | exit 0; `Totals: 27 passed, 0 failed (27 items)`; OpenAPI check and skills check passed |
| `pnpm test:coverage`                                                                                    | exit 0; `Tests 1177 passed (1177)`; all files 96.92% lines                              |
| `pnpm build`                                                                                            | exit 0                                                                                  |
| `openspec validate f26-churn-model --strict`                                                            | `Change 'f26-churn-model' is valid`                                                     |

Rerun on 2026-12-09 after the combined signals (owner decision, ADR 0019):

| Command                                                                                                 | Result                                                                |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `python -m pytest -q tests/churn/test_churn_model.py` before the code (Red)                             | `27 failed, 36 passed`: the new tests failed for the missing code     |
| `python -m pytest -q` (in `ml/`)                                                                        | `160 passed, 7 skipped`                                               |
| `F26_TEST_DATABASE_URL=…/f26_churn_test python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `4 passed`                                                            |
| `python -m churn_model train … --version churn-signals-2026-12-09`                                      | `Model churn-signals-2026-12-09: 9 validation events, goal met: True` |
| `pnpm format:check`                                                                                     | `All matched files use Prettier code style!`                          |
| `pnpm verify`                                                                                           | exit 0; `Totals: 27 passed, 0 failed (27 items)`                      |
| `pnpm test:coverage`                                                                                    | exit 0; `Tests 1177 passed (1177)`; all files 96.92% lines            |
| `pnpm build`                                                                                            | exit 0                                                                |
| `openspec validate f26-churn-model --strict`                                                            | `Change 'f26-churn-model' is valid`                                   |

- The 7 skipped Python tests are the #13 PostgreSQL tests, which need `psql`.
  They run in the CI `ml` job.
- The Red, Green and Refactor evidence is in the change folder.

## Related artifacts

- Task: [docs/tasks/churn-model.md](../tasks/churn-model.md)
- Proposal: [proposal.md](../../openspec/changes/f26-churn-model/proposal.md)
- Specification:
  [specs/churn-model/spec.md](../../openspec/changes/f26-churn-model/specs/churn-model/spec.md)
- Design: [design.md](../../openspec/changes/f26-churn-model/design.md)
- Tasks: [tasks.md](../../openspec/changes/f26-churn-model/tasks.md)
- Validation report:
  [docs/data/churn-model-validation.md](../data/churn-model-validation.md)
- ADRs:
  - [ADR 0018](../adr/0018-weekly-churn-scoring-in-the-api.md) (new);
  - [ADR 0012](../adr/0012-churn-risk-table-contract.md),
    [ADR 0006](../adr/0006-erp-sync-scheduling.md) and
    [ADR 0001](../adr/0001-repository-structure.md) (followed).

## Usage

See `ml/README.md`, section "Churn model and weekly scoring". In short:

1. Run `ml/sql/churn_scoring_role.sql` as the database owner and set the role
   password with `ALTER ROLE`.
2. Set `CHURN_DATABASE_URL` in the API environment and restart it.
3. To retrain, run `python -m churn_model train` on an authorized copy of the
   portal database, then commit the new `model.json`.

## Implementation notes

- **Role in tests.** The PostgreSQL scoring test only runs against a base
  database named `f26_churn_test`. It sets the cluster-wide `churn_scoring`
  password to a synthetic value, and at the end it removes the role's login
  and drops its disposable database.
- **Review corrections (citi-review-change, 2026-12-08).**
  - The PostgreSQL fixture checks its target before any change.
  - `train` refuses an order coverage end after the last clean receivable sync,
    through `ensure_order_coverage`, which the #13 export now shares.
  - The API log carries the codes of the skipped customers.
  - The `train` command has tests for its refusals.
  - The goal in the spec now includes the precision condition.
- **Debt: the combination search.** `OVERDUE_TITLE` and
  `INTERVAL_RATIO_CUTOFF` in `ml/churn_model/training.py` hold the result of
  the ADR 0019 search. Before a retraining, add the search to `train` with its
  tests, or rerun it by hand and record the result in a new ADR.
- **Dropped feature.** The 12-month variation is left out of the model: no
  training row has 24 months of history.
