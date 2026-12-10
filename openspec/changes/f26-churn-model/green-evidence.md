# F26 churn model — Green evidence

Run on 2026-12-08 (Windows, Python 3.12.10, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`). Synthetic data only.

## Implementation

- **`ml/churn_features` (#13)**
  - `shift_day` lets the trailing windows start on any day. At a month start it
    equals the previous `shift_month`.
  - `customer_purchases` names the merge of legacy and ERP purchases that the
    export already did.
  - `libpq_dsn` names the URL normalisation.
  - No definition changed: `tests/churn/test_churn_dataset.py` gives `37 passed`
    before the new package was written.
- **`ml/churn_model`** has one file per concern:
  - `features` (any reference);
  - `evaluation` (events, warnings, false alarms);
  - `reasons` (Portuguese templates);
  - `model` (JSON artifact, bands);
  - `scoring` (Recife week, history threshold, coverage refusal);
  - `training` (scikit-learn L2 logistic regression, cut-offs, halves);
  - `postgres` (customers, append);
  - `__main__` (`score` and `train`).
- **`ml/sql/churn_scoring_role.sql`**: an idempotent role with `SELECT` on four
  tables and `INSERT` on `ChurnRisk`.
- **`ml/requirements.txt`**: `scikit-learn==1.9.1`.
- **`src/modules/churn-scoring/churn-scoring.scheduler.ts`**:
  - the scheduler runs at start and 6 hours after each run ends;
  - the runner calls `execFile` without a shell, passing only `PATH`,
    `DATABASE_URL` and `PYTHONUNBUFFERED`, with a 10-minute timeout and
    redacted summaries.
- **`src/shared/config/env.ts`**: `CHURN_DATABASE_URL` (optional, PostgreSQL)
  and `CHURN_PYTHON` (default `python3`).
- **`src/server.ts`**: starts and stops the scheduler.
- **Five typed test environments** gained `CHURN_PYTHON`, because the
  `Environment` type now requires it.
- **`Dockerfile`, `.dockerignore` and `scripts/test-container.mjs`**:
  - the `churn-scoring` stage and the runtime Python, plus the copied packages;
  - client data and the venv kept out of the build context;
  - a smoke step that runs `score --help` inside the image (not run yet; an
    expensive gate).

## Spec deviation found in Green

The first insert used `ON CONFLICT DO NOTHING`. With the scoring role it
failed: `InsufficientPrivilege ERROR: permission denied for table ChurnRisk`.
PostgreSQL needs `SELECT` on the conflict columns for that clause.

The spec gives the role no read access to `ChurnRisk`, so the implementation
changed and the spec stayed. Each row is inserted under its own savepoint, and
a unique violation skips that row. Design D6 records it.

## Commands and results

| Command                                                                                                                               | Result                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `ml/.venv/Scripts/python -m pytest tests/churn/test_churn_model.py -q --tb=short` (in `ml/`)                                          | `33 passed in 12.38s`                                                            |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `3 passed in 3.26s` (after the savepoint change; before it `2 failed, 1 passed`) |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`, without the database URL)                                                           | `129 passed, 7 skipped in 6.00s`                                                 |
| `pnpm exec vitest run src/modules/churn-scoring src/shared/config/env.test.ts`                                                        | `Test Files 2 passed (2)`, `Tests 33 passed (33)`                                |
| `pnpm typecheck`                                                                                                                      | exit 0                                                                           |
| `pnpm lint`                                                                                                                           | exit 0                                                                           |
| `pnpm exec vitest run --maxWorkers=2`                                                                                                 | `Test Files 53 passed (53)`, `Tests 1096 passed (1096)`                          |
| `pnpm test:architecture`                                                                                                              | `Test Files 1 passed (1)`, `Tests 3 passed (3)`                                  |

## Homologation adjustments (task 8.3)

- **`ml/churn_model/reasons.py`:** `reads_toward_risk` says whether a value
  reads toward risk, against it, or neither:
  - a purchase change reads by its own sign;
  - recency reads above the mean;
  - counts and values read below the mean;
  - payment variables read only toward risk, above the mean and above zero.

  `main_reason` keeps only the variables whose contribution and value both read
  in the band's direction. When none does, it falls back to the days since the
  last order.

- **`ml/churn_model/model.py`:** `deviations` exposes each standardised value.
  `contributions` and `predict` reuse it.
- **`ml/churn_model/training.py`:** the report includes `thresholds`, the
  candidate high cut-offs with their events found 30 days ahead and their
  precision.

| Command                                                                                                                               | Result                           |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`)                                                                                     | `132 passed, 7 skipped in 2.37s` |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `3 passed in 3.23s`              |

## Review corrections (task 9.4)

- **`ml/churn_model/__main__.py`:** `train` reads the last clean receivable
  sync and refuses an order coverage end after `order_coverage_limit`, with the
  same message as the #13 export. Nothing is written.
- **`src/modules/churn-scoring/churn-scoring.scheduler.ts`:**
  - the runner returns `skipped`, the codes printed as `skipped <code>:`;
  - the scheduler logs `{ summary, skipped }` in "Churn scoring finished".
- **The long-run mock** in the scheduler test gained `skipped: []` for the new
  outcome type.

| Command                                                                                                                               | Result                  |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`)                                                                                     | `137 passed, 7 skipped` |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `4 passed`              |
| `pnpm exec vitest run src/modules/churn-scoring`                                                                                      | `Tests 10 passed (10)`  |
| `pnpm typecheck`, `pnpm lint`                                                                                                         | exit 0                  |
