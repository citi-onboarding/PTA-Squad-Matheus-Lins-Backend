# F26 churn model — Red evidence

All tests use synthetic data. Run on 2026-12-08 (Windows, Python 3.12.10,
Node 26 with `NODE_OPTIONS=--no-experimental-webstorage`).

## Python unit tests

Command, from `ml/`:

```text
.venv/Scripts/python -m pytest tests/churn/test_churn_model.py -q --tb=line
```

Result: `33 failed in 2.77s`. Every test fails at the public module it needs,
for example `Failed: #25 has no churn_model.training module (churn_model)`.
The failing tests cover:

- the #13 features recomputed at any reference;
- the Sunday validation grid;
- events found at T−35 and at T−21;
- the rule's 29 days;
- the returns on day 89 and the events too early to evaluate;
- the false alarms (purchase on day 70, reaching day 90, flagging everyone, a
  customer already lost);
- the bands and cut-offs;
- the Portuguese reasons;
- the model artifact;
- the scoring week in Recife;
- the coverage refusal;
- the customers skipped for lack of history;
- the training split and report.

## PostgreSQL integration

The command runs against a disposable database created next to
`F26_TEST_DATABASE_URL`. Locally, the Docker PostgreSQL 17 of the backend
compose was used, with an empty `f26_churn_test` created by
`createdb -U postgres f26_churn_test`:

```text
F26_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/f26_churn_test \
  .venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q --tb=short
```

- First run: `3 errors`, because the base database did not exist locally (it
  exists in CI). This was a fixture prerequisite, not the behavior; the
  database was created and the tests were rerun.
- Second run: `3 errors in 5.92s`. The migrations applied to
  `f26_churn_model_test`, and the setup stopped at
  `FileNotFoundError: ... ml\sql\churn_scoring_role.sql`. The scoring role
  script does not exist yet.

## Vitest

```text
pnpm exec vitest run src/modules/churn-scoring src/shared/config/env.test.ts
```

Result: `Test Files 2 failed (2)`, `Tests 2 failed | 22 passed (24)`.

- `churn-scoring.scheduler.test.ts` fails with
  `Cannot find module './churn-scoring.scheduler.js'`. Neither the scheduler
  nor the runner exist yet.
- The two new `env.test.ts` cases fail on their assertions:
  - `expected undefined to be 'python3'`;
  - `expected undefined to be 'postgresql://churn_scoring:secret@db:…'`.

  The 22 existing cases still pass.

## Homologation adjustments (task 8.2)

```text
.venv/Scripts/python -m pytest tests/churn/test_churn_model.py -q --tb=line
```

Result: `12 failed, 24 passed in 2.26s`.

- **11 reason tests:** the 3 new scenarios, the 3 existing reason tests and 5
  template cases. They fail with `TypeError: main_reason() takes 3 positional
arguments but 4 were given`: the reason does not receive the value's
  direction yet.
- **The training report test** fails with `KeyError: 'thresholds'`: there is no
  table of candidate cut-offs.

The current behavior on the three new scenarios, called without the direction:

| Scenario                                     | Expected                               | Current                                                    |
| -------------------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| HIGH, +414% in 6 months, 8 orders            | `Fez 8 pedidos nos últimos 12 meses.`  | `Comprou 414% mais nos últimos 6 meses.`                   |
| LOW, maximum delay of 7 days, 30 orders      | `Fez 30 pedidos nos últimos 12 meses.` | `Atrasou um pagamento em até 7 dias nos últimos 12 meses.` |
| HIGH, nothing reads toward risk, 10 days ago | `Último pedido há 10 dias.`            | `Comprou 50% mais nos últimos 3 meses.`                    |

## Review corrections (task 9.3)

Findings of citi-review-change on 2026-12-08.

| Finding                                        | Command                                                                           | Result                                                                                                                                                                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5: `train` beyond the last clean sync          | `pytest tests/churn/test_churn_model.py -q --tb=line -k train_command`            | `1 failed, 3 passed`: `assert (0, True) == (1, False)`. The command trained and wrote both files with an end of 2026-12-08 after the clean sync of 2026-12-08.                                  |
| 4: `train` without rows or events, and success | same                                                                              | The three other cases already pass: no training rows and no validation event exit 1 without files. They cover the scenario and the AC1 matrix.                                                  |
| 2: skipped codes in the API log                | `pnpm exec vitest run src/modules/churn-scoring`                                  | `2 failed \| 8 passed`: the runner returns `{ status, summary }` without `skipped`, and the scheduler logs no codes.                                                                            |
| 1: the fixture checks its target               | `pytest tests/churn/test_churn_scoring_postgres.py -q` with the corrected fixture | `4 passed`. The correction is test code, so it was checked against a temporary copy without the check, which reached the database connection before refusing: `1 failed`. The copy was deleted. |
