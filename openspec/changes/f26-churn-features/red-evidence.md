# F26 RED evidence

## Contract review

PRD §6.4 RN-18 defines the lost state for a previous buyer with at least 90 days since the last invoiced order. DocuData F26 defines the supervised target over the days after the reference. A customer with a previous order on R−61 and a return on R+40 crosses the elapsed threshold, and has label 0 under the forward-window contract. The tests cover this distinction, the configurable horizon and the approved inclusive day 90.

Future-issued ERP versions are excluded before resolving title duplicates at the reference. A current ERP upsert can already have overwritten a past spreadsheet title or changed a historical field. No older title version is available to reconstruct from the portal schema. See the design for the coverage limitation.

## Execution

The sandbox has Python 3.14.10. The RED run used cached pytest 9.1.1 and its dependencies through a temporary wrapper. The wrapper set the import path for cached packages and ran `python -m pytest -c ml/pytest.ini --confcutdir=ml/tests/churn`. The repo's Python 3.12 environment and full backend gates are pending.

| Run after the wrapper                                                                                       | Result                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ml/tests/churn/test_churn_dataset.py::test_ac1_manual_dictionary_and_unique_rows`                          | `1 failed`, assertion `F26 has no public Python dataset exporter`.                                                                                                                                                                                                                        |
| `-q --tb=no ml/tests/churn/test_churn_dataset.py`                                                           | `19 failed`, all at the public exporter prerequisite.                                                                                                                                                                                                                                     |
| `-q --tb=short ml/tests/churn/test_churn_postgres.py` with a dedicated disposable `f26_churn_test` database | PostgreSQL 18.6, all seven Prisma migrations applied, synthetic fixture setup completed, `2 failed`. The successful-export case asserted exit 0 and saw `No module named churn_features`. The insufficient-coverage case expected a coverage error and saw the same missing-module error. |

These failures establish that the intended entry points are unavailable. The feature assertions and CLI checks are specified, with their actual dataset comparisons pending the approved implementation. The independently calculated sample arithmetic and calendar boundaries were checked separately.

The real loaded historical dataset remains unverified. The synthetic integration used only a temporary PostgreSQL instance and a select-only export role.

## Independent review corrections

- `python -m pytest -c ml/pytest.ini -q --tb=short ml/tests/churn/test_churn_dataset.py::test_conflicting_order_item_statuses_abort_export_safely ml/tests/churn/test_churn_dataset.py::test_consistent_multi_item_orders_preserve_day_90_label ml/tests/churn/test_churn_postgres.py::test_fixture_query_password_is_absent_from_psql_arguments_and_failure`: `5 failed, 2 passed`. The four mixed-status cases did not raise. The synthetic credential marker appeared both in the arguments and in the failure traceback. Both consistent-status controls passed.
- `python -m pytest -c ml/pytest.ini -q --tb=short ml/tests/churn/test_churn_postgres.py::test_conflicting_order_items_on_day_90_reject_postgres_export`: `1 failed` after the seven migrations applied in disposable PostgreSQL. The CLI exited 0 and wrote a CSV when a second item made the day-90 order inconsistent.

## ERP receivables as purchases (task 6.2)

Command: `python -m pytest -q` in `ml/` (Python 3.12.7, no `psql`, so the PostgreSQL scenarios are skipped locally and run in CI). Result: `9 failed, 85 passed, 4 skipped`. Every failure is an assertion on the missing behavior:

- One ERP order with three installments: count `0` instead of `1`.
- The same ERP order number for two customers: recency `153` instead of `26` (no ERP purchase).
- An ERP order number equal to a legacy order: 12-month count `4` instead of `5`.
- Source boundary: a legacy line dated 2026-10-02 still counted (`1` instead of `0`).
- ERP purchase on day 90 after 2026-08-31: target `1` instead of `0`. Day 91 already gives `1`.
- ERP order without installment 1: no `ValueError`.
- Coverage limit from the last clean receivable sync: `order_coverage_limit` does not exist (3 cases).

The new PostgreSQL scenario (`test_erp_purchases_extend_coverage_to_the_last_clean_receivable_sync`) needs `psql` and runs in the CI job.
