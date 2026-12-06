---
title: Churn model features
date: 2026-12-03
owners: [Eduardo Feliciano]
tags: [F26, US-026, RN-17, RN-18, RN-20]
related_specs:
  [openspec/changes/f26-churn-features/specs/churn-training-data/spec.md]
related_adrs: [ADR-0001]
---

# Churn model features

## Objective

Build the monthly customer purchase and payment features and the 90-day churn target for the DistriLux training dataset, with chronological development and validation periods. This is Sprint 2 Data work, estimated at 3 points, on branch `feat/f26-churn-features`.

## Scope

### Included

- Reproducible Python extraction from the portal database, a feature dictionary, a chronological split, and the more-than-60-days baseline.
- Synthetic unit and disposable PostgreSQL integration tests, with pytest in CI.

### Out of scope / Non-goals

Sprint 3 model training and validation, risk persistence, screens, and changes to upstream history loads or ERP synchronization.

## Rules and contract

| Item       | Definition                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Purchase recency, frequency, value and value variation, payment delays, configurable 90-day target, baseline and split. See the linked design. |
| Uniqueness | One row per customer and reference month in the eligible, fully observed cohort. Count each receivable number once.                            |
| Listing    | Chronological output, ordered by customer code within each month.                                                                              |
| Update     | Not applicable.                                                                                                                                |
| Deletion   | Not applicable.                                                                                                                                |
| Errors     | Report unavailable or insufficient documented source coverage and invalid configuration without exposing data or credentials.                  |

## Acceptance criteria

- [ ] AC1. Given the loaded history, when the script runs, then it produces one row per eligible customer and month with all dictionary variables.
- [ ] AC2. Given a manually checked sample, when the output is compared, then the target matches RN-18.
- [ ] AC3. Given the split, when checked, then validation months follow training months.
- [ ] AC4. Given the same inputs, when rerun, then the script produces the same output.

## Technical constraints

- Python under `ml/`, outside the portal, per PRD 9.2 and ADR 0001. Read the portal database.
- Use cleaned history through September 2026 and ERP receivables issued from October 1, 2026. Exclude cancelled orders. Features use only events through the reference month.
- The same configurable target horizon applies to all segments, with a 90-day default as decided by DistriLux on December 2, 2026.
- Add pytest to CI and preserve the backend gates.

## Context and references

- DocuData F26 (official task supplied by the owner); PRD US-026, RN-17, RN-18, RN-20, §§7, 9.2, 12.4; ADR 0001. This dataset enables Sprint 3 training and validation.
- Official dependencies: load and clean spreadsheet customers and receivables; load and clean spreadsheet orders; persist, schedule, and expose the latest ERP synchronization. Implementations exist on the branch. See the change design for dataset availability and coverage limits.

### Official checklist

1. Fill in the task template and open the OpenSpec change.
2. Write the feature dictionary and target definition.
3. Implement the customer-month feature script.
4. Define the chronological training and validation split.
5. Compute the 60-day rule baseline.
6. Check leakage and the target on a sample by hand.
7. Include the ml/ tests (pytest) in CI.
8. Write the summary in docs/changes and open the PR with green CI.
9. After merge: run openspec archive, mark docs/changes as shipped, and update the change and ADR indexes.

## Pending decisions

None. The preliminary technical definitions are subject to the SDD checkpoint. Dataset availability and source coverage are evidence gaps, tracked in the design.
