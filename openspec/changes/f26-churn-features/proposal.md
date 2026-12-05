## Why

F26 supplies the reproducible customer-month dataset needed to train and benchmark DistriLux churn risk in Sprint 3 (US-026, RN-18, RN-20). Validation must use later observations without sharing future outcomes with training.

## What Changes

- Define and generate monthly purchase and payment variables from the cleaned legacy history and ERP receivables in the portal database (RN-17).
- Label fully observed months using the configurable 90-day horizon and calculate the more-than-60-days baseline.
- Document coverage, the dataset contract, and reproducible execution. Run pytest in CI.
- Model training and validation, risk persistence, UI, and upstream ingestion are outside F26.

## Capabilities

### New Capabilities

- `churn-training-data`: Customer-month features, target, chronological split and baseline.

### Modified Capabilities

None.

## Impact

- Python batch under `ml/` reads a consistent portal database snapshot. API, OpenAPI and schema migrations are outside the change.
- The dataset uses customer codes and financial aggregates. Keep exports private and emit aggregate diagnostics only.
- Document parameters, source limitations, output and validation evidence for the data team.
