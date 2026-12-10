# ml/: data and machine learning

Python code for the DistriLux data work: the legacy spreadsheets profile (F11, US-011) and the churn-risk model (F26). It lives outside `src/` and is not part of the Node.js build. See ADR 0001.

## Layout

```text
ml/
├── requirements.txt        pinned Python dependencies
├── pytest.ini              test configuration
├── churn_features/          read-only portal extract and deterministic monthly CSV
├── churn_model/            churn model training, validation and weekly scoring (model.json)
├── sql/                    churn_scoring_role.sql, the role of the weekly scoring
├── legacy_profile/         tested package: readers, format and duplicate detection,
│                           reference and anomaly checks, ERP cross-check, report
├── scripts/export_erp.py   one-off export of ERP customers, products, and receivables
├── notebooks/              analysis notebooks; they only call the packages
├── tests/                  pytest suite with synthetic data only
└── data/raw/               original client files and ERP export (ignored by Git)
```

Rules for this folder:

- `ml/data/raw/` holds client data with CNPJs and names. Only its `.gitkeep` is versioned; never commit its content.
- Never edit, convert, or re-save the original spreadsheets. Copy them byte for byte into `ml/data/raw/`.
- Commit notebooks with outputs cleared, because outputs can contain client data.
- Logic goes in a package with tests; notebooks only call it.

## Environment setup

Requires Python 3.12. From the repository root (PowerShell):

```powershell
py -3.12 -m venv ml/.venv
ml/.venv/Scripts/python -m pip install -r ml/requirements.txt
```

On macOS or Linux, use `python3.12 -m venv ml/.venv` and `ml/.venv/bin/python`.

## Run the tests

```powershell
cd ml
.venv/Scripts/python -m pytest
```

The tests use synthetic data and a fake ERP, so they need neither the client files nor network access.

## Legacy spreadsheets profile (F11)

1. Copy `Clientes - Comercial.xlsx`, `Pedidos 2025-2026 - Comercial.xlsx`, and `titulos.csv` into `ml/data/raw/` without opening them.
2. Export the ERP lists used for the cross-check. The key stays in the environment and is never written to disk:

   ```powershell
   $env:ERP_API_KEY = "<team key>"
   ml/.venv/Scripts/python ml/scripts/export_erp.py
   ```

   This writes `ml/data/raw/erp/{clientes,produtos,titulos}.json`. `ERP_BASE_URL` is optional and defaults to `https://pta-erp-api.onrender.com`.

3. Run the notebook:

   ```powershell
   ml/.venv/Scripts/python -m jupyter nbconvert --to notebook --execute --inplace ml/notebooks/01-legacy-profile.ipynb
   ```

   It writes the tables to `ml/data/raw/profile-tables.md`. Clear the outputs before committing:

   ```powershell
   ml/.venv/Scripts/python -m jupyter nbconvert --clear-output --inplace ml/notebooks/01-legacy-profile.ipynb
   ```

The result is published in `docs/data/legacy-spreadsheets-profile.md`.

## Churn training dataset (F26)

F26 prepares the training and validation data for US-026. Run from `ml/` using the environment installed above. Set `DATABASE_URL` through the environment to an authorized portal PostgreSQL URI with read access. The command reads `LegacyOrderLine` and `Receivable` in one read-only, repeatable-read transaction. The Python driver is installed with the pinned requirements.

The following parameters illustrate a run **only if** an authorized snapshot has verified coverage over these dates. Keep the output in a private directory such as the ignored `ml/data/raw/`.

```sh
.venv/bin/python -m churn_features \
  --order-coverage-start 2025-01-01 --order-coverage-end 2026-11-30 \
  --payment-coverage-start 2025-01-01 --payment-coverage-end 2026-11-30 \
  --validation-month 2026-05 --target-days 90 --output data/raw/churn-features.csv
```

- Coverage dates are inclusive and must come from reviewed source data. Review successful loads and syncs, event-date ranges, pending records and completeness of settlements on older titles. A maximum event date or a successful sync alone cannot establish complete coverage.
- `--validation-month` is the first validation month in `YYYY-MM`. All train labels end strictly before its first day. The intervening months are omitted. Full future order coverage is required for every label. The command rejects a split with no eligible rows on either side.
- Purchases come from the legacy orders up to 2026-09-30 and from ERP receivables issued from 2026-10-01 (decision of 2026-12-02: an order is invoiced when the ERP issues its receivables). One ERP purchase exists per customer and ERP order number, dated on the issue of installment 1 and valued at the sum of its installments. The ERP reuses order numbers across customers, and ERP numbers are never matched with legacy order numbers. An ERP order without installment 1, with installments issued on different dates, or whose installment count differs from the total written in them stops the export. Spreadsheet receivables and portal orders never create purchases.
- `--order-coverage-end` cannot pass the day before the last successful receivable sync without rejected records started (Recife date), nor 2026-09-30 without such a sync after it. The command reads that sync and rejects a later end.
- `--target-days` defaults to 90 and applies equally to all customers. With the clean receivable sync of 2026-12-01, August 2026 is the last labelable month at 90 days; September closes once a clean sync starts after 2026-12-29.
- `--output` names the CSV. Export uses UTF-8 and LF, ISO reference dates, integer cents and flags, six decimal places for ratios and averages, and an empty field for null. Column order is fixed. Rows sort by reference date and customer code. Identical snapshot contents and parameters produce identical bytes.

### Feature dictionary

R is the last day of the reference month in Recife. Each trailing window includes its first day and R. The cohort begins at the first observed invoiced purchase for each customer. Cancelled orders are excluded.

| Field                                                       | Definition                                                                                                                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customer_code`, `reference_date`                           | Customer identity and R. The pair is unique.                                                                                                                                          |
| `recency_days`                                              | Days since the last observed invoiced order through R.                                                                                                                                |
| `purchase_count_{3,6,12}m`                                  | Distinct invoiced orders in the trailing 3, 6 or 12 calendar months.                                                                                                                  |
| `purchase_value_cents_{3,6,12}m`                            | Sum of the corresponding invoiced order lines in cents.                                                                                                                               |
| `purchase_value_change_pct_{3,6,12}m`                       | 100 × (current window value − preceding equal window value) / preceding value.                                                                                                        |
| `payment_delay_mean_days_12m`, `payment_delay_max_days_12m` | Mean and maximum of max(0, paid date − due date) over titles paid in the last 12 months through R. The mean includes on-time and early payments.                                      |
| `late_payment_pct_12m`                                      | 100 × number of titles paid after due date / number paid during the same window.                                                                                                      |
| `churn_target`                                              | 1 for an eligible buyer with no invoiced order from R+1 through R+H inclusive, otherwise 0. An elapsed 90-day inactivity streak followed by a return within that horizon is target 0. |
| `baseline_over_60_days`                                     | 1 only when recency exceeds 60 days.                                                                                                                                                  |
| `split`                                                     | `train` or `validation`.                                                                                                                                                              |

Covered purchase windows with no orders yield zero for count and amount. Incomplete windows, undefined ratios and payment windows with no eligible paid title yield null. A 12-month variation needs 24 months of purchase coverage. Use spreadsheet titles issued before October 2026 and ERP titles issued from October onward, deduplicated by title number with ERP precedence among eligible versions. Future issues and payments are excluded at the reference. Current customer and receivable statuses are excluded from feature calculation. The cleaned snapshot does not preserve earlier versions of overwritten titles or changes to order status. Corrected facts can affect historical rows, so this dataset reconstructs event dates from the observed snapshot.

### F26 tests

Run `python -m pytest` from `ml/` with the installed environment. The F26 integration tests also require Node.js 22, the repository's pnpm dependencies, and `psql`. Set `F26_TEST_DATABASE_URL` to an empty disposable database named `f26_churn_test` using a role that can apply migrations and create the synthetic reader role. Start with a fresh disposable instance for each integration run. The fixture applies the repository migrations, inserts synthetic data and exercises the CLI with a select-only role. CI supplies this database and runs the full Python suite alongside the existing backend gates.

## Churn model and weekly scoring (F26, task #25)

`churn_model` learns the early rule of ADR 0019: HIGH with 54 days or more without buying and at least one signal (a mean delay above `--delay-cutoff` days, default 2, on the last 10 titles paid; an overdue open title; or above 5 times the usual purchase interval), MEDIUM with 54 days or more otherwise, LOW below. The overdue title and the 5 times are fixed in `training.py`, as chosen once by the ADR 0019 search; `train` does not search them again. It learns each band's rate of reaching 90 days on the training Sundays and validates the model on the Sundays from the validation month against the rule "more than 60 days without buying", per churn event and with false alarms (PM decision of 2026-12-08). Then it scores the ACTIVE customers every week. The validation result is in `docs/data/churn-model-validation.md`. Scoring needs only the standard library and `psycopg2`; training also needs `scikit-learn`, for the all-variable comparison models of the report.

### Train and validate

Run from `ml/`, with `DATABASE_URL` set to an authorized copy of the portal database. The coverage rules are those of the dataset above:

```sh
.venv/bin/python -m churn_model train \
  --order-coverage-start 2025-01-01 --order-coverage-end 2026-12-07 \
  --payment-coverage-start 2025-01-01 --payment-coverage-end 2026-12-07 \
  --validation-month 2026-05 --delay-cutoff 2 --version churn-signals-2026-12-09 \
  --model-output churn_model/model.json --report-output data/raw/churn-model-report.json
```

- `--model-output` is the artifact the scoring loads. It holds the cut-offs, the band probabilities, the version and the coverage start dates, and no customer row. Commit it.
- The report JSON holds aggregates only: events, warnings, precision and alerts per week of the model and the rule, the delay-only proposal at 1 and 2 days, both halves of training and of validation, and the all-variable comparison models. Keep it in the ignored `data/raw/`.
- Each all-variable comparison model takes as its high cut-off the threshold with the most events found 30 days ahead on the training Sundays among those whose precision is at least the rule's; without one, the threshold with the highest precision.

### Score the week

```sh
DATABASE_URL=<churn_scoring connection> .venv/bin/python -m churn_model score [--reference-date YYYY-MM-DD] [--model PATH]
```

- `calculatedAt` is Monday 00:00 in Recife of the current week. The features are calculated at the Sunday before. `--reference-date` must be a Sunday.
- Rows are written for ACTIVE customers whose first invoiced purchase is at least 90 days before the Sunday. The others are printed as `skipped <code>: insufficient history` and get no row, never a LOW band.
- A second run in the same week writes nothing. The command refuses to score, writing nothing, when the last clean receivable sync started on or before the Sunday.
- The main reason is the variable that weighed most toward the band, among those whose value reads in the band's direction. Otherwise it is the days since the last order.

### Scoring role and schedule

1. As the database owner, after the migrations: `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f ml/sql/churn_scoring_role.sql`. It is idempotent.
2. Set the password outside the repository: `ALTER ROLE churn_scoring LOGIN PASSWORD '<secret>';`.
3. Set `CHURN_DATABASE_URL` in the API environment. The API then runs the command at start and 6 hours after each run ends (ADR 0018). The image sets `CHURN_PYTHON` to its own venv.

### F26 model tests

`tests/churn/test_churn_model.py` uses synthetic data only. `tests/churn/test_churn_scoring_postgres.py` needs `F26_TEST_DATABASE_URL`, like the dataset tests. It creates its own disposable `f26_churn_model_test` database next to it and runs the role script. It also sets the cluster-wide `churn_scoring` role password to a synthetic value, so never point it at a server whose `churn_scoring` role is in use.

## Churn results written to the portal (F27 contract)

The scoring job (#25) writes its results to the `ChurnRisk` table of the portal database; the API only reads it (ADR 0012, RN-18, RN-20).

- One row per customer and calculation time: `customerCode` (an existing `Customer.code`), `calculatedAt`, `probability` (0 to 1), `band` (`HIGH`, `MEDIUM`, or `LOW`), `mainReason` (plain-language Portuguese, never blank), and `modelVersion`. `createdAt` is filled by the database.
- Each run appends rows with a new `calculatedAt`; never update or delete earlier rows. The API serves only the latest row of each customer.
- The database rejects a repeated `(customerCode, calculatedAt)`, a probability outside 0 to 1, a blank reason, and an unknown customer.
- `modelVersion = "local-sample"` is reserved for the local sample data of `pnpm db:seed:churn`.
- Changing these columns or rules needs a new migration and a new ADR.
