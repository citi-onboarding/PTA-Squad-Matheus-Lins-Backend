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

### D1. Early rule on days without buying with payment and purchase signals (ADR 0019)

- Revised on 2026-12-09 after the manager's analysis. The first version, an L2
  logistic regression on every #13 variable, found 0 of 9 events 30 days
  ahead: it learned mostly days without buying and flagged too late.
- HIGH: 54 days or more without buying and at least one signal: a mean delay
  above 2 days on the last 10 titles paid up to the Sunday, an overdue open
  title, or days without buying above 5 times the usual purchase interval.
  MEDIUM: 54 days or more otherwise. LOW: the rest. A customer already 90 days
  without buying stays HIGH with probability 1.
- 54 days is fixed by the goal (90 − 30 − 6). 2 days is the team's choice,
  passed as `--delay-cutoff`; training does not decide between 1 and 2 days.
- The manager's proposal, the delay alone, found 5 of 9 on the #25 period and
  missed the goal. The overdue title and the 5 times were then chosen on the
  extended training Sundays only: the combination with the most events found
  30 days ahead whose precision was at least the rule's in both training
  halves.
- That choice was made once, outside the `train` command; its table is in ADR 0019. The code fixes the overdue title and the 5 times
  (`OVERDUE_TITLE`, `INTERVAL_RATIO_CUTOFF` in `training.py`), and `train`
  only recomputes the band probabilities. Making `train` search the
  combinations again is debt, recorded in the change summary (PM decision of
  2026-12-10).
- The band probabilities are the training rates of reaching 90 days. The
  cut-offs, the band probabilities, the coverage start dates and
  `modelVersion` (`churn-signals-<training date>`) go to
  `ml/churn_model/model.json`, which is committed and holds no customer row.
- Scoring is plain Python, so the API image needs no numpy or scikit-learn.
- `scikit-learn` stays pinned for training only: the logistic regression and a
  gradient boosting on every #13 variable are trained as comparisons in the
  report and never written to the artifact.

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

### D4. Cut-offs never chosen on validation

- The task text says cut-offs are chosen on validation; the manager's
  correction of 2026-12-09 says that fits the test, and it prevails (ADR 0019).
- Training runs on every Sunday before the validation month and sees nothing
  from it onward.
- The report shows the manager's proposal, the delay alone at 1 and 2 days,
  on training and validation, and the metrics on each half of the training
  Sundays and of the validation references.
- The all-variable comparison models choose their high cut-off on the
  training Sundays against the rule.

### D5. Main reason

- Each band has a Portuguese template with the customer's own values. HIGH
  names its first signal, in the order delay, overdue title, usual interval:
  - HIGH: "Está há 56 dias sem comprar e pagou os últimos títulos com 6 dias
    de atraso, em média."
  - HIGH: "Está há 56 dias sem comprar e tem título vencido sem pagamento."
  - HIGH: "Está há 56 dias sem comprar, 7 vezes o seu intervalo habitual de 8
    dias."
  - MEDIUM: "Está há 56 dias sem comprar; costumava comprar a cada 12 dias."
  - LOW: "Último pedido há 5 dias; costuma comprar a cada 11 dias."
  - lost: "Está há 95 dias sem comprar e já passou do prazo de 90 dias."
- The usual interval is the median gap between purchase days; without two
  purchase days the sentence stops after the days without buying.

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

### D8. Python inside the API image, scheduled by the API (PM proposal, ADR 0018)

The PM proposed this on 2026-12-08 and will confirm it with the team; ADR 0018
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
- [The 2-day cut-off is a judgement] → The report shows the 1-day cut-off next
  to it and states that training does not decide between them.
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
