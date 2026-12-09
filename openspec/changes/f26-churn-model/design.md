## Context

- #13 (`ml/churn_features`) exports monthly customer rows with the features,
  the 90-day target, the 60-day baseline and the chronological split. It reads
  one read-only snapshot of `LegacyOrderLine`, `Receivable` and `SyncRun`.
- `ChurnRisk` (ADR 0012) is append-only, unique per customer and
  `calculatedAt`. The API serves the latest row of each ACTIVE customer.
- The API runs the ERP sync with an in-process scheduler (ADR 0006). Its image
  has no Python.
- The local history is complete through the day before the last clean
  receivable sync: legacy orders up to 2026-09-30, ERP receivables afterwards.

## Goals / Non-Goals

**Goals:**

- Training and validation that a reviewer can repeat from the same snapshot
  and parameters.
- Scoring that needs only the standard library and the database driver.
- One rule set for the run, whether it comes from the schedule or by hand.

**Non-Goals:**

- Hyperparameter search, other algorithms, or online retraining. The model is
  retrained by hand with the same command when the PM asks.
- Explaining more than one reason per customer.

## Decisions

### D1. L2 logistic regression, trained with scikit-learn and exported to JSON

- Training uses `scikit-learn` (pinned in `ml/requirements.txt`) on the #13
  training rows.
- Preprocessing is recorded in the artifact:
  - nulls become the training median;
  - cents and counts become `log1p`;
  - percentage changes are clipped to [−100, 300];
  - every input is standardised.
- The fitted coefficients, the preprocessing, the cut-offs, the coverage start
  dates and `modelVersion` (`churn-logreg-<training date>`) go to
  `ml/churn_model/model.json`, which is committed. The artifact holds
  aggregates of the training data only, no customer row.
- Scoring applies the formula in plain Python, so the API image needs no numpy
  or scikit-learn.
- Rejected:
  - gradient boosting: its reasons are harder to explain in one Portuguese
    sentence, and scoring would need the library in the image;
  - a hand-written optimizer: it reinvents a tested library;
  - pickling the estimator: it ties scoring to the library version and is
    unsafe to load.

### D2. Features at any reference reuse the #13 definitions

- A function computes one customer's features at any day R. Each trailing
  window runs from R+1 shifted back n calendar months up to R, so at a month
  end it is the #13 window.
- A unit test asserts that its values equal `export_dataset` at month ends.
  The #13 export itself is not changed.

### D3. Validation on a weekly grid, events per purchase streak

- Validation references are the Sundays from the first day of the validation
  month, the grid production uses.
- Events and flags follow the spec. A purchase streak runs from one invoiced
  purchase to the next.
- The rule is evaluated analytically: it fires on day 61, so 29 days of
  warning.
- The model counts as found when it flags HIGH at T−30 or earlier.
- False alarms are counted per flagged streak, for both methods, only while the
  customer has fewer than 90 days without buying. Flagging an already-lost
  customer is not a prediction.
- "Beat the rule" means:
  - at least 70% of events found 30 days ahead (the rule finds 0% that early);
  - with a share of correct flags not lower than the rule's.

  The report states both numbers whether or not they are met.

### D4. Cut-offs chosen on validation, as the task requires

- The high cut-off follows the spec rule; the medium cut-off is the training
  churn rate.
- Choosing and measuring on the same period is optimistic. The report says so.
  It also shows the metrics on the first and second halves of the validation
  references.

### D5. Main reason

- For each feature, the contribution is the coefficient times the standardised
  value.
- The reason is the largest contribution in the direction of the band, among
  the features the customer has whose value also reads in that direction
  (homologation adjustment of 2026-12-08). The value's direction is its
  standardised deviation from the training mean, or the sign of the change for
  the purchase variations. Without this filter, the real model gave reasons
  such as "Comprou 414% mais" for HIGH risk and "Atrasou um pagamento em até 7
  dias" for LOW risk: the count and value windows move together, and some
  learned weights are counterintuitive.
- Toward risk: recency above the mean, counts and values below it, a negative
  change, delays and late share above the mean and above zero. Against risk:
  the opposite, except payment variables, which never explain LOW. When
  nothing qualifies, the reason falls back to the days since the last order.
- Each feature has a Portuguese template filled with the customer's own raw
  value. Examples:
  - "Comprou 60% menos nos últimos 3 meses."
  - "Último pedido há 75 dias."
  - "Fez 1 pedido nos últimos 6 meses."
  - "Pagou 40% dos títulos com atraso nos últimos 12 meses."
- Recency always exists, so a reason always exists.
- The training report lists every candidate high cut-off with its events found
  30 days ahead and its precision. On the real data no cut-off matched the
  rule's precision, and the table shows the cost of reaching the 70% goal.

### D6. The scoring week and idempotency

- `calculatedAt` is Monday 00:00 in Recife of the current week. The features
  are calculated at the Sunday before. `--reference-date` can override the
  Sunday for a manual run.
- Rows are inserted in one transaction, each under its own savepoint. A row
  whose (customer, `calculatedAt`) already exists hits the unique key and is
  skipped, so every run in a week produces the same rows and never updates.
  `ON CONFLICT DO NOTHING` was the first choice, but PostgreSQL requires
  `SELECT` on the conflict columns for it, and the scoring role has no read
  access to `ChurnRisk` (found in Green, 2026-12-08).
- Before writing, the command checks the coverage limit (`order_coverage_limit`
  from #13). An unsynchronized week is refused, not scored as if the customers
  had stopped buying.

### D7. One role, created by an operations script

- `ml/sql/churn_scoring_role.sql` is idempotent: it creates `churn_scoring`
  when missing and grants:
  - `SELECT` on `Customer`, `LegacyOrderLine`, `Receivable` and `SyncRun`;
  - `INSERT` on `ChurnRisk`;
  - `USAGE` on its id sequence.

  The operator sets the password with `ALTER ROLE` and builds
  `CHURN_DATABASE_URL`.

- Reads run in a read-only repeatable-read transaction, as in #13. The write
  runs in its own transaction.
- Rejected: a Prisma migration. Roles are cluster-wide, they need
  `CREATEROLE`, and they would put a password or a login decision in the
  schema history.

### D8. Python inside the API image, scheduled by the API (PM proposal, ADR 0017)

The PM proposed this on 2026-12-08 and will confirm it with the team; ADR 0017
is written with status `proposed` until then.

- A `churn-scoring` Dockerfile stage installs Debian's `python3` and
  `python3-venv`. It creates `/opt/churn-venv` and installs only
  `psycopg2-binary`, at the version read from `ml/requirements.txt`.
- The runtime copies the venv, Debian's `python3`, and the `churn_features` and
  `churn_model` packages with the model artifact. It sets
  `CHURN_PYTHON=/opt/churn-venv/bin/python`.
- Debian bookworm ships Python 3.11 while CI runs 3.12, so the scoring code
  avoids 3.12-only syntax. `pnpm test:container` runs the scoring command's
  help inside the image.
- `ChurnScoringScheduler` lives in a new module `src/modules/churn-scoring/`,
  because modules do not import each other. It reuses the ADR 0006 shape:
  - it is started by `src/server.ts` after listen and never by `createApp`;
  - it runs once at start, then arms one timer 6 hours after each run ends;
  - every failure is caught and logged.
- The command runs with `execFile`, without a shell. It gets
  `DATABASE_URL=<CHURN_DATABASE_URL>` and `cwd` `ml/`, plus a 10-minute
  timeout. Only the exit code, a short sanitised summary and the codes of the
  skipped customers are logged.
- Rejected: one timer every 7 days. A restart would reset it, and a refused
  run would wait a whole week. Several runs per week are cheap and idempotent.

## Risks / Trade-offs

- [Few events in validation, since only a few months are labelled] → The
  report shows the counts behind each percentage and the half-period split.
- [Optimistic cut-off] → It is stated in the report and the PM decides with the
  real number (task goal).
- [Python 3.11 in the image vs 3.12 in CI] → The container smoke test runs the
  command inside the image, and the code avoids 3.12-only syntax.
- [Several API instances would score concurrently] → The unique key and the
  skipped duplicates keep the result correct. ADR 0006 already requires one
  instance.
- [Larger image] → A separate stage and only the scoring dependency. The size
  difference is recorded in the change document.

## Migration Plan

1. Deploy the image. Without `CHURN_DATABASE_URL` the scheduler stays off, so
   nothing changes.
2. Run the role script as the database owner, set the role password, and set
   `CHURN_DATABASE_URL`.
3. Restart the API. The first run writes this week's rows.

Rollback: unset `CHURN_DATABASE_URL`. The rows written stay valid under ADR 0012.
