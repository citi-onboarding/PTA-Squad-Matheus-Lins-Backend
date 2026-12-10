## Why

The churn screens (#26, #27) read `ChurnRisk`, but only the local sample writes
to it. Task #25 (F26, US-026, RN-18, RN-20) trains the churn model on the #13
dataset. It proves on a later period whether the model warns sooner and more
accurately than the rule "more than 60 days without buying". It then records a
weekly risk for every active customer so the sellers act before the customer is
lost.

## What Changes

- A Python model package under `ml/` trains on the #13 training rows and
  validates on a later period. The validation follows the PM decision of
  2026-12-08:
  - per churn event, the model finds the event when it flagged the customer
    HIGH at least 30 days before the day the customer reaches 90 days without
    buying;
  - the 60-day rule enters the same events with the warning it really gives
    (29 days);
  - for both, the report shows how many of the flagged customers really went 90
    days without buying (false alarms).
- HIGH, MEDIUM and LOW come from an early rule on days without buying with
  three signals: the recent payment delay, an overdue open title and the usual
  purchase interval (revised on 2026-12-09, ADR 0019). The cut-offs are
  fixed by the goal and by the team, never chosen on validation, and recorded
  with the model. The model artifact (cut-offs, band probabilities, version)
  is committed; it holds no client data.
- A main reason in plain Portuguese states the customer's days without buying
  and, by band, the signal that made it HIGH or its usual purchase interval.
- The report compares the model with the rule, the manager's delay-only
  proposal at 1 and 2 days, and two
  all-variable models trained only for comparison.
- A scoring command writes one `ChurnRisk` row per active customer with enough
  history:
  - each row carries `modelVersion` and `calculatedAt`, the start of the week in
    Recife;
  - running it again in the same week adds nothing;
  - a customer without enough history gets no row and is logged;
  - the command refuses to score when the ERP receivables are not complete
    through the reference date.
- A database role script gives the scoring read access to its four source
  tables and insert access to `ChurnRisk` only.
- The API image gains a separate Python stage with only the scoring
  dependencies. The API runs the command weekly with an in-process scheduler,
  following the ADR 0006 pattern, when `CHURN_DATABASE_URL` is set. This
  decision is recorded in ADR 0018.
- A validation report for the homologation in `docs/data/`, with aggregates
  only.
- Not included: API routes and screens (#24, #26, #27), automatic retention
  actions, changes to the `ChurnRisk` columns or rules (ADR 0012) or to the #13
  feature definitions, and demand forecasting.

## Capabilities

### New Capabilities

- `churn-model`: training and validation against the 60-day rule, risk bands,
  the main reason, and the weekly scoring that writes `ChurnRisk`.

### Modified Capabilities

None. `churn-training-data` (#13) is reused without changing its requirements.

## Impact

- **API:** no route or OpenAPI change. `src/server.ts` starts a second
  in-process scheduler. New optional environment variables:
  `CHURN_DATABASE_URL`, which turns the scheduler on, and `CHURN_PYTHON`.
- **Database:** no migration. The role script (an operations step) creates the
  scoring role and its grants; `ChurnRisk` keeps the ADR 0012 contract. Rows are
  only appended, and `local-sample` stays reserved for the seed.
- **Security:** the scoring connects with its own role. The role reads only
  `Customer`, `LegacyOrderLine`, `Receivable` and `SyncRun` and writes only to
  `ChurnRisk`. The password stays in the environment. Logs carry customer codes
  and counts only.
- **Delivery:**
  - the runtime image grows by a Debian Python and `psycopg2-binary`, built in
    a separate stage;
  - `scikit-learn` is used only for training and is pinned in
    `ml/requirements.txt`;
  - the container smoke test checks that the scoring command starts inside the
    image.
- **Observability:** each run logs the reference week, the rows written, the
  customers skipped for lack of history, and the failures; it never logs
  secrets.
- **Documentation:** ADR 0018, `ml/README.md`, the validation report in
  `docs/data/`, and `docs/changes/f26-churn-model.md`.
