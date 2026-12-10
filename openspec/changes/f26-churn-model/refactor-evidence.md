# F26 churn model — Refactor evidence

Run on 2026-12-08. Observable behavior unchanged.

## Changes

- **`ml/churn_model/model.py`**: `ChurnModel.probability` is separate from
  `predict`. Training scores every customer at every validation Sunday with
  `probability` and no longer builds a Portuguese reason for each of them.
  `predict` reuses the same contributions for the probability and the reason.
- **`ml/churn_model/training.py`**: the helper `summary` is renamed
  `with_found_ahead_share`, after what it adds to an evaluation.
- **Python 3.11 compatibility (the Debian Python of the API image)**: no change
  was needed.

## Commands and results

| Command                                                                                                                                                                                                                                               | Result                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `docker run --rm -v <ml>:/ml:ro -w /ml python:3.11-slim-bookworm sh -c "pip install pytest==9.2.0 scikit-learn==1.9.1 psycopg2-binary==2.9.11; python -m pytest -q --noconftest tests/churn/test_churn_model.py; python -m churn_model score --help"` | `Python 3.11.18`, `33 passed in 3.54s`, and the `score` usage printed |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`)                                                                                                                                                                                                     | `129 passed, 7 skipped in 2.11s`                                      |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q`                                                                                                                 | `3 passed in 7.95s`                                                   |
| `pnpm exec vitest run src/modules/churn-scoring src/shared/config/env.test.ts`                                                                                                                                                                        | `Tests 33 passed (33)`                                                |

`--noconftest` skips the shared `ml/tests/conftest.py`, which imports pandas
for the F11 tests. Pandas is not installed in that container, and the churn
model tests do not use the conftest.

## Homologation adjustments (task 8.4)

- **`ml/churn_model/reasons.py`:** the chain of conditions in
  `reads_toward_risk` became the table `ABOVE_MEAN_READS`, which gives the
  direction a value above the mean reads in for each variable. The payment rule
  (only toward risk, above zero) and the purchase-change rule (its own sign) are
  unchanged. The `main_reason` signature is wrapped.

| Command                                                                                                                               | Result                           |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`)                                                                                     | `132 passed, 7 skipped in 2.03s` |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `3 passed in 2.70s`              |

## Review corrections (task 9.5)

- **`ml/churn_features/__init__.py`:** `ensure_order_coverage` raises the
  coverage-limit error. The #13 export (`churn_features/__main__.py`) and
  `train` both call it, and the message is unchanged.
- **Scoring week:** `scoring.ensure_complete` keeps its own message, because it
  tells the operator to wait for a sync after the reference.

| Command                                                                                                                               | Result                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `ml/.venv/Scripts/python -m pytest -q` (in `ml/`)                                                                                     | `137 passed, 7 skipped in 2.37s`                                                   |
| `F26_TEST_DATABASE_URL=postgresql://…/f26_churn_test ml/.venv/Scripts/python -m pytest tests/churn/test_churn_scoring_postgres.py -q` | `4 passed in 2.64s`                                                                |
| `pnpm format:check`                                                                                                                   | `All matched files use Prettier code style!`                                       |
| `pnpm verify`                                                                                                                         | exit 0; `Tests 1097 passed (1097)`; `Totals: 26 passed, 0 failed (26 items)`       |
| `pnpm build`                                                                                                                          | exit 0                                                                             |
| `pnpm test:container`                                                                                                                 | exit 0; `score --help` inside the image; `Production container smoke test passed.` |
