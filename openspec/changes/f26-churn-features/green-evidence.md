# F26 GREEN evidence

## Validation

Python 3.12.16 and pytest 9.2.0 were used. The integration fixture applied all seven portal migrations on fresh PostgreSQL 18.6 instances and called the export CLI with a select-only role. CI is configured to run the suite on Python 3.12 with PostgreSQL 17.

| Command                                                                                                                 | Observed result                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `python -m pytest -c ml/pytest.ini -q ml/tests/churn/test_churn_dataset.py::test_ac1_manual_dictionary_and_unique_rows` | `1 passed` in the narrow Green run.                                                                                                                                                |
| `python -m pytest -c ml/pytest.ini -q ml/tests/churn` with the synthetic database                                       | `21 passed in 4.13s`.                                                                                                                                                              |
| `python -m pytest -c ml/pytest.ini -q ml/tests` with a fresh synthetic database                                         | `79 passed in 3.17s` on the final implementation.                                                                                                                                  |
| `pnpm format:check`                                                                                                     | `All matched files use Prettier code style!`                                                                                                                                       |
| `pnpm verify`                                                                                                           | Typecheck and lint passed, `595 passed` backend unit tests and `3 passed` architecture tests. Strict OpenSpec reported `15 passed, 0 failed`. OpenAPI and skills checks completed. |
| `pnpm test:coverage`                                                                                                    | `595 passed`, 97.57% statements, 97.08% branches, 98.33% functions, and 97.42% lines.                                                                                              |

The backend checks used Node.js 22.23.1 and the repository pin pnpm 12.5.1. The first sandboxed `pnpm verify` was denied local socket creation and a read-only Git subprocess. The rerun with those permissions passed. The build and consolidation remain pending.

## Acceptance and independent sample

| Criterion | Evidence                                                                                                                                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1       | One row per eligible customer-month and every ordered dictionary column. For the synthetic reference of 2026-05-31, expected and actual recency were 0, 3/6/12-month counts were 2/3/4, and totals were 800/1,000/1,100 cents. Variations were +300%, +900%, and null. Mean delay was 1 day, max was 2 days and 50% of paid titles were late. Baseline was 0. |
| AC2       | Purchases on days 89, 90 and 91 yielded 0, 0 and 1. A return on day 40 after the reference yielded 0 even after a streak of more than 90 elapsed days between purchases. Configurable horizon, cancellations and incomplete follow-up were exercised.                                                                                                         |
| AC3       | The May 2026 split admitted training references through December 2025. January 31 was excluded because its 90-day target ends on May 1. Validation references were May and June 2026.                                                                                                                                                                         |
| AC4       | Repeated real reads of the same synthetic database produced identical CSV bytes. Unit tests also permuted inputs and checked the fixed column and row order.                                                                                                                                                                                                  |

Seven deliberate defects in disposable source copies all triggered assertion failures in the corresponding tests. The mutations changed purchase totals, payment delay, title deduplication, the day-90 target boundary, the day-60 baseline boundary, the split equality condition, and customer ordering. The repository implementation was unmodified by this exercise.

## Remaining work and source limitations

Official checklist items 1–7 are implemented and verified on synthetic inputs. The GitHub Actions job has not been observed in a PR. Real-snapshot validation, the change summary, PR, and post-merge archive and index updates remain open. The authorized aggregate-only probe could not access the configured local portal database or its required tables, so no real-data run was made. Overwritten title versions and historical status changes cannot be reconstructed from the current schema.

## Independent review corrections

The reader preserves all order item statuses. The calculation validates all items of each covered order before filtering cancellations. Conflicting statuses stop the export with a diagnostic that contains no record identifiers. The PostgreSQL test fixture moves URI authentication values to the environment, captures subprocess output, and reports sanitized command and migration failures.

- The seven focused unit cases passed, including both consistent-status controls and the synthetic query password regression.
- `python -m pytest -c ml/pytest.ini -q ml/tests` with a fresh disposable PostgreSQL database: `87 passed in 3.43s`, including the day-90 mixed-status CLI case with all seven migrations.
- The hand-calculated fixture with consistent order statuses produced byte-identical CSV before and after the fix. The full suite also reran the future-event invariance, target, baseline, split and repeated-export assertions.
- `pnpm format:check` and `openspec validate f26-churn-features --strict` passed.

### Final verification after review corrections

The Refactor review retained the production implementation and tightened the credential regression to verify that the synthetic password reaches the subprocess through its environment. Final Python verification reported `87 passed in 4.04s` against disposable PostgreSQL with the seven migrations. Backend format, verify, coverage and build all passed. Strict OpenSpec validation reported `15 passed, 0 failed (15 items)` during verify.

## Real loaded history

Run on 2026-12-05 against a disposable copy of a portal database with a successful ERP sync, after the F11 load of the three legacy files (`legacy-customers` loaded 125, `legacy-receivables` loaded 7,955, `legacy-orders` loaded 15,325 lines). Only aggregates are recorded.

- Coverage: invoiced orders exist in every month from January 2025 to September 2026 (order dates 2025-01-02 to 2026-09-30). Spreadsheet titles were issued from 2025-01-02 to 2026-09-30 and ERP titles from 2026-10-01. Payments exist in every month from February 2025, the first due month. No order has items with different statuses.
- Command: `--order-coverage-start 2025-01-01 --order-coverage-end 2026-09-30 --payment-coverage-start 2025-01-01 --payment-coverage-end 2026-09-30 --validation-month 2026-05 --target-days 90`. Exit 0.
- AC1: 1,648 rows for 120 customers, no repeated customer-month, every dictionary column present. Nulls follow the coverage rule: the 12-month windows and the 12-month payment metrics are null before December 2025, and the 12-month value change is null in every row (24 months of coverage needed).
- AC2: the target and the recency of all 1,648 rows were recalculated independently in SQL from `LegacyOrderLine` (distinct invoiced orders, Recife dates, days R+1 to R+90). 0 differences.
- AC3: training references from 2025-01-31 to 2025-12-31 (1,408 rows, target rate 5.2%); validation references 2026-05-31 and 2026-06-30 (240 rows, target rate 9.6%). January to April 2026 are left out.
- AC4: two separate runs produced byte-identical CSV files.
- Baseline on the validation months: the "more than 60 days without buying" rule flags 32 rows, 19 of them churn, out of 23 churn rows (precision 0.594, recall 0.826). Sprint 3 compares the model against these values.

## ERP receivables as purchases on the loaded history

Task 6.3. `python -m pytest -q` in `ml/`: `96 passed, 4 skipped` (the PostgreSQL scenarios need `psql` and run in CI). Then, on a new disposable copy with the F11 load (same counts as above) and the clean receivable sync started 2026-12-01 21:25 in Recife:

- `--order-coverage-end 2026-11-30 --payment-coverage-end 2026-11-30`, other parameters unchanged: exit 0, 1,888 rows for 120 customers, no repeated customer-month; two runs byte-identical.
- `--order-coverage-end 2026-12-01`: exit 1, `Order coverage cannot extend beyond 2026-11-30 …`, no file.
- Independent SQL purchases: 4,640 legacy orders with only invoiced items before 2026-10-01 and 281 ERP orders (customer + ERP order number, receivables issued from 2026-10-01). The target, recency, and 3-month count and value of all 1,888 rows: 0 differences.
- Training 2025-01-31 to 2025-12-31 (1,408 rows, target rate 5.2%); validation 2026-05-31 to 2026-08-31 (480 rows, target rate 9.0%).
- Baseline on validation: 67 flagged, 37 of them churn, out of 43 churn rows (precision 0.552, recall 0.860).
