## 1. SDD

- [x] 1.1 Inspect the branch, history loads, ERP sync, portal schema, source coverage evidence, Python and CI.
- [x] 1.2 Write the task, proposal, delta spec, preliminary dictionary, split and test plan.
- [x] 1.3 Validate the change in strict mode.
- [x] 1.4 Obtain explicit approval of the SDD and RED plan, including the target boundary interpretation.

## 2. Red

- [x] 2.1 Write the Python unit scenarios from the acceptance matrix, including the independent sample below.
- [x] 2.2 Write PostgreSQL integration tests on synthetic data using the deployed migrations and a disposable database. Exercise source selection, identity, cancelled and sent-only orders, date conversion, missing coverage and repeated extraction.
- [x] 2.3 Run the narrowest pytest scenario first and record commands and observed failures in [RED evidence](red-evidence.md).
- [x] 2.4 Review the RED evidence and obtain explicit Green approval.

## 3. Green

- [x] 3.1 Implement only the necessary read-only PostgreSQL extraction, monthly features, label, split, baseline and deterministic output. Rerun the same tests.
- [x] 3.2 Add an independent Python 3.12 pytest CI job with a disposable PostgreSQL 17 service and the existing Prisma migration command. Reuse the repository's Node and pnpm setup for the migration step. Run unit and integration tests and preserve the existing backend quality job.
- [x] 3.3 Document installation, invocation, parameters, output and tests in ml/README.md. Record the [Green evidence](green-evidence.md).
- [x] 3.4 Review the Green evidence and obtain explicit Refactor approval.

## 4. Refactor

- [x] 4.1 Review the read-only extraction, calculations, and CLI separation. Retain the implementation, rerun the tests and verify temporal leakage detection and byte equality.

## 5. Consolidation

- [x] 5.1 Verify actual coverage and the target on an independently reviewed private sample. Report aggregate evidence and limitations without logging customer data.
- [x] 5.2 Run Python unit and integration tests, `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build` and strict OpenSpec validation. Use citi-verify-scope for any additional applicable gates.
- [x] 5.3 Record actual evidence in [docs/changes](../../../docs/changes/f26-churn-features.md), evaluate the ADR and update the change index.
- [ ] 5.4 Prepare and open the PR with green CI through the authorized Git workflow.
- [ ] 5.5 After merge, obtain explicit archive confirmation, archive the change, mark it shipped and update the indexes.

## 6. Official checklist

1. Fill in the task template and open the OpenSpec change.
2. Write the feature dictionary and target definition.
3. Implement the customer-month feature script.
4. Define the chronological training and validation split.
5. Compute the 60-day rule baseline.
6. Check leakage and the target on a sample by hand.
7. Include the ml/ tests (pytest) in CI.
8. Write the summary in docs/changes and open the PR with green CI.
9. After merge: run openspec archive, mark docs/changes as shipped, and update the change and ADR indexes.

## 7. Acceptance matrix

| Criterion                       | Python unit tests                                                                                                                                                                                                                                                                                                                              | PostgreSQL integration evidence                                                                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1 Monthly rows and dictionary | Unique key and full column list. Check distinct orders, windows at both boundaries, cents and variation, cancellations, no prior purchase, zero denominator and incomplete history. Check payment delays, title identity, same-day and future payments, current status ignored, and future-event invariance. Check baseline at 60 and 61 days. | Seed customer, legacy orders, sent-only portal order, spreadsheet and ERP titles. Check the real joins, cutoff, uniqueness, timestamps, payment visibility and migration constraints. |
| AC2 RN-18 target                | Independent hand-worked rows, days 89/90/91, no prior purchase, cancelled future order, configurable horizon, equal treatment across segments and incomplete horizons with and without an observed purchase.                                                                                                                                   | Extract dated fixtures through PostgreSQL and verify target values against the same independent expectations.                                                                         |
| AC3 Chronological split         | Test validation after training, a horizon ending on the day before validation, equality at validation start, exclusion of the gap and empty splits.                                                                                                                                                                                            | Run the CLI on a migrated disposable database, checking month ranges and failure for insufficient declared coverage.                                                                  |
| AC4 Repeatability               | Compare CSV bytes across repeats and input permutations. Check column order, nulls and decimal formatting.                                                                                                                                                                                                                                     | Repeat the extraction against unchanged synthetic data and compare bytes. Verify read-only execution.                                                                                 |

## 8. Independent sample for RED

For a reference of 2026-05-31, assume verified continuous coverage from 2025-01-01 through 2026-09-30. A synthetic customer purchased for 100 cents on 2025-06-01, 200 on 2026-02-28, 300 on 2026-03-01, and 500 on 2026-05-31 in two product lines. A cancelled 900-cent order on 2026-05-30 contributes zero. By hand, recency is 0, the 3/6/12-month counts are 2/3/4 and the corresponding totals are 800/1,000/1,100 cents. The prior 3-month total is 200, giving a 300% increase. The prior 6-month total is 100, giving a 900% increase. The prior 12-month window is incomplete, so that change is null. Baseline is 0.

Two eligible paid titles have delays of 0 and 2 days, with the latter paid on May 31. A title with a June 1 payment and an unpaid title leave the metrics at mean 1, max 2 and 50% late. An October boundary fixture separately exercises source selection and duplicate title numbers. The database enforces title uniqueness, so test conflicting sources through the stored precedence path, not by disabling its constraint.

Give separate eligible customers next invoiced purchases on August 28, 29 and 30 (days 89, 90 and 91). The expected labels are 0, 0 and 1. With H=89, the August 29 case yields 1. An August 29 cancellation also yields 1 if no other purchase occurs in the horizon. With coverage only through August 28, exclude this reference under H=90. At the same May 31 reference, April 1 and March 31 last-purchase dates give baseline 0 and 1 respectively.

## 9. Independent review corrections

- [x] 9.1 Add and run RED regressions for mixed order statuses and fixture credential handling.
- [x] 9.2 Obtain explicit Green approval, apply the minimal fixes, and rerun the regressions.
- [x] 9.3 Obtain explicit Refactor approval, review both fixes, rerun the applicable gates, and update the change summary and validation evidence.

## 6. ERP receivables as purchases (decision of 2026-12-02)

- [x] 6.1 Specify the purchase source boundary, the ERP order grouping, and the coverage limit from the last clean receivable sync.
- [x] 6.2 Red: unit scenarios for the ERP order grouping, the source boundary, the day-90 target with an ERP purchase, the missing first installment and the coverage limit; a PostgreSQL scenario for the extended coverage.
- [x] 6.3 Green: read the ERP receivable fields and the last clean receivable sync, derive ERP purchases, and replace the fixed September limit of the command.
- [x] 6.4 Refactor, rerun the Python suite and the backend gates, run the export on the loaded history, and update `ml/README.md` and `docs/changes/f26-churn-features.md`.
