---
change_id: f26-churn-features
date: 2026-12-03
status: in-progress
owners: [Eduardo Feliciano]
tags: [F26, US-026, RN-17, RN-18, RN-20, data]
related_adrs: [ADR-0001]
openspec_change: openspec/changes/f26-churn-features/
---

# Prepare the churn training dataset

## Objective

Prepare a reproducible customer-month dataset with purchase and payment features, the forward churn target, and a baseline for Sprint 3 model training and validation (F26, US-026).

## Change made

- Added a Python command under `ml/`. The PostgreSQL reader selects the necessary fields in one repeatable-read, read-only transaction. The calculation operates on the returned snapshot. The CLI validates run parameters and writes the CSV.
- Added an independent Python 3.12 CI job with PostgreSQL 17. The integration tests apply all repository migrations to a disposable database and run the command with a select-only role.
- Kept the Green implementation during Refactor. The reader, calculation, and CLI have distinct responsibilities, and the review identified no simplification worth a code change.

- Applied the two independent review corrections. Validate all item statuses of a covered order before filtering cancellations, and fail with a sanitized diagnostic if they conflict. The PostgreSQL test fixture passes URI authentication through the environment and suppresses sensitive subprocess diagnostics.

## Resulting behavior

| DocuData acceptance criterion                                         | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1. One row per eligible customer and month with the full dictionary | Verified the ordered columns and unique customer-month key. The hand-calculated 3/6/12-month counts were 2/3/4, totals were 800/1,000/1,100 cents, and variations were +300%, +900%, and null. Mean delay was 1 day, maximum 2 days, and 50% paid late. Tests exercise date boundaries, cancelled orders, title deduplication, incomplete windows, and the baseline at 60 and 61 days. Conflicting order item statuses now prevent CSV generation. |
| AC2. Target agrees with the reviewed sample                           | Purchases on future days 89, 90, and 91 yielded 0, 0, and 1. A return within the forecast window yields 0 even if the customer crossed the elapsed RN-18 inactivity threshold. The configurable horizon defaults to 90 days for all customers. The PostgreSQL regression rejects a mixed-status order on day 90.                                                                                                                                   |
| AC3. Validation follows training                                      | In the May 2026 split fixture, training ended in December 2025. January 31 was omitted because its 90-day horizon ends on May 1, the first day of validation. Incomplete future horizons were excluded.                                                                                                                                                                                                                                            |
| AC4. Same inputs produce the same output                              | Tests compared CSV bytes across reordered inputs, repeated calculations, and separate command invocations against unchanged PostgreSQL fixtures.                                                                                                                                                                                                                                                                                                   |

## Impact

The portal schema, HTTP contract, and backend quality job are unchanged. The batch introduces a pinned PostgreSQL driver under `ml/` and writes customer-level financial aggregates to the requested private file. Model training, risk persistence, and screens remain outside F26.

ADR evaluation: Not applicable for a new ADR. The offline batch follows ADR 0001 and uses the existing portal PostgreSQL boundary. The local driver and CSV serialization are reversible choices for this dataset. They do not introduce an infrastructure provider, a shared portal interface, or a new cross-cutting security or compatibility rule. The data and time contract is recorded in the OpenSpec design and specification.

## Validations executed

- `python -m pytest -c ml/pytest.ini -q ml/tests`: `79 passed in 3.16s` with Python 3.12.16, pytest 9.2.0, and a fresh disposable PostgreSQL 18.6 instance. The suite included all 21 F26 cases and applied all seven migrations.
- Three isolated calculation mutations caused the corresponding assertions to fail. The mutations admitted a future purchase into recency, admitted a future payment into delays, and allowed a future ERP title to suppress a historical title. The source used for the review remained unchanged.
- Workflow YAML validation confirmed that every pre-existing job, gate, trigger, and workflow-level setting matched the branch baseline. The new job is configured for Python 3.12, PostgreSQL 17, and the full pytest suite. The remote workflow run awaits the PR.
- `pnpm format:check`: `All matched files use Prettier code style!`
- `pnpm verify`: typecheck and lint completed, 595 backend unit tests and 3 architecture tests passed, strict OpenSpec reported `15 passed, 0 failed (15 items)`, and OpenAPI and skills checks completed.
- `pnpm test:coverage`: 595 passed. Coverage was 97.57% statements, 97.08% branches, 98.33% functions, and 97.42% lines.
- `pnpm build`: typecheck and TypeScript production compilation exited 0. Backend gates used Node.js 22.23.1 and pnpm 12.5.1.
- `openspec validate f26-churn-features --strict`: `Change 'f26-churn-features' is valid`.

After the two review corrections, the full Python suite reported `87 passed in 4.04s` on fresh disposable PostgreSQL with all seven migrations. The credential regression checked that the synthetic query password is present in the subprocess environment and absent from its arguments and failure diagnostics. The original sample with consistent statuses produced identical CSV bytes before and after the corrections. Backend format, verify, coverage, and build were rerun successfully, including 595 unit tests, three architecture tests, and 15 strict OpenSpec items.

Real loaded history (2026-12-05, disposable copy with the F11 load of the three legacy files, aggregates only; details in the [GREEN evidence](../../openspec/changes/f26-churn-features/green-evidence.md#erp-receivables-as-purchases-on-the-loaded-history)): with order and payment coverage from 2025-01-01 to 2026-11-30, validation month 2026-05, and 90 days, the export produced 1,888 rows for 120 customers with no repeated customer-month, using 4,640 legacy orders and 281 ERP orders. An independent SQL recalculation of the target, the recency, and the 3-month count and value of every row found 0 differences. Training covers 2025-01-31 to 2025-12-31 and validation 2026-05-31 to 2026-08-31. Two runs gave byte-identical files, and a coverage end of 2026-12-01 was rejected without a file. On the validation months the 60-day baseline has precision 0.552 and recall 0.860. Before the ERP purchases, with coverage up to 2026-09-30, validation had only May and June (1,648 rows, precision 0.594, recall 0.826).

## Related artifacts

- [DocuData task transcription](../tasks/f26-churn-features.md)
- [Proposal](../../openspec/changes/f26-churn-features/proposal.md), [specification](../../openspec/changes/f26-churn-features/specs/churn-training-data/spec.md), [design](../../openspec/changes/f26-churn-features/design.md), and [checklist and tasks](../../openspec/changes/f26-churn-features/tasks.md)
- [RED evidence](../../openspec/changes/f26-churn-features/red-evidence.md) and [GREEN evidence](../../openspec/changes/f26-churn-features/green-evidence.md)
- [ADR 0001](../adr/0001-repository-structure.md)

## Usage

Use the pinned Python environment, an authorized read-only portal connection, verified coverage dates, and a private output location. Installation, command flags, cutoff, CSV fields and the dictionary are documented in [ml/README.md](../../ml/README.md#churn-training-dataset-f26).

## Implementation notes

- The loaded history was checked on a disposable copy: invoiced orders cover every month from January 2025 to September 2026 and payments every month from February 2025. With that coverage, the 12-month windows and payment metrics start in December 2025, so they are null in most training rows, and the 12-month value change is always null.
- Purchases after September 2026 come from ERP receivables (decision with DistriLux on 2026-12-02: sales are invoicing, and an order is invoiced when the ERP issues its receivables, RN-17, RN-18). Legacy orders count up to 2026-09-30 and ERP receivables from 2026-10-01, so October is counted once. One purchase exists per customer and ERP order, not per installment, dated on the issue of installment 1 and valued at the sum of the installments. ERP titles are never linked to legacy orders: October ERP order numbers coincide with April legacy order numbers.
- The ERP order number is not unique across customers: in the 2026-12-01 data, 16 of 265 ERP order numbers belong to two customers, with different issue dates. The purchase key is therefore customer + ERP order number, which gives 281 ERP orders. The export checks every ERP order: installment 1 is present, all installments share one issue date, and the installment count equals the total written in them (`k/n`). On 2026-12-01 the 281 orders passed the three checks. They come only from ERP receivables issued from 2026-10-01 to 2026-12-01 (all 502 ERP receivables, none earlier), and none belongs to the test order 70002: ERP order numbers range from 43700 to 44057, and no portal order has an ERP number in that database.
- Order coverage after September ends the day before the last successful receivable sync without rejected records started (Recife date); the command rejects a later end. With the sync of 2026-12-01, the coverage ends on 2026-11-30 and August 2026 is the last reference month at 90 days; September closes once a clean sync starts after 2026-12-29.
- The snapshot supplies final order states and the current versions of titles. A later correction or ERP overwrite can remove or change a historical fact. Filtering by event dates prevents future events from entering calculated features under the observed snapshot, but cannot recover point-in-time source versions.
- Official checklist items 1–7 were verified with synthetic evidence and on the loaded history. Item 8 has its change summary, with PR and remote CI pending. Item 9 awaits merge, explicit archive confirmation and the shipped/index updates.
