## Purpose

Trains and validates the DistriLux churn model against the 60-day rule and
records, every week, the churn risk band, probability and main reason of each
active customer in the portal database (US-026, RN-18, RN-20).

## ADDED Requirements

### Requirement: Chronological training and validation

Training SHALL see only data from before the validation month. It SHALL
measure the model on every Sunday, in Recife, from two months after the order
coverage start through the last Sunday before the validation month, seeing
only purchases, titles and payments up to the day before the validation month;
a streak whose outcome falls after that day is left out. It SHALL also measure
the model and the rule on each half of those Sundays. The all-variable models
SHALL train on the #13 training rows, whose 90-day horizon ends before the
validation month. Validation SHALL
measure the model only at weekly references, each one a Sunday from the first
day of the validation month onward. The command SHALL refuse coverage that
leaves either side empty, and an order coverage end after the last day with
complete invoiced purchases: the day before the last successful receivable
sync without rejected records, as in the #13 export.

#### Scenario: Validation comes after training

- **WHEN** training runs with validation month 2026-05 and order coverage
  from 2025-01-01 through 2026-11-30
- **THEN** the training Sundays run from 2025-03-02 through 2026-04-26,
  seeing nothing after 2026-04-30
- **AND** every validation reference is a Sunday on or after 2026-05-01

#### Scenario: Insufficient coverage is refused

- **WHEN** the coverage leaves no training rows or no validation event
- **THEN** the command exits with an error and writes neither a model nor a
  report

#### Scenario: Coverage beyond the last clean receivable sync is refused

- **WHEN** the last clean receivable sync started on 2026-12-08 in Recife and
  training asks for an order coverage end of 2026-12-08
- **THEN** the command exits with an error naming the coverage limit
  2026-12-07 and writes neither a model nor a report

### Requirement: Recent payment delay

The recent payment delay of a customer at a reference SHALL be the mean days
late of its last 10 titles paid on or before the reference. A title counts
once, in the source that owns its issue date (spreadsheet before October 2026,
ERP from then on). An early payment SHALL count as 0 days late. A payment after
the reference SHALL never be seen. A customer with no paid title on or before
the reference SHALL have no recent payment delay.

#### Scenario: The last ten titles paid

- **WHEN** a customer paid twelve titles, 1 to 12 days late, and eleven of
  them were paid on or before the reference
- **THEN** its recent payment delay is 6.5 days, the mean of the titles paid
  2 to 11 days late

#### Scenario: Early payment and no payment

- **WHEN** a customer paid one title 4 days early and another 4 days late
- **THEN** its recent payment delay is 2 days
- **AND** a customer with no paid title has no recent payment delay

#### Scenario: A payment after the reference is not seen

- **WHEN** a customer's only title is paid the day after the reference
- **THEN** the customer has no recent payment delay at the reference

### Requirement: Overdue open title

A customer SHALL have an overdue open title at a reference when one of its
titles, counted once in the source that owns its issue date, was issued on or
before the reference, was due before the reference and was not paid on or
before the reference. A title without a due date SHALL never be overdue.

#### Scenario: Unpaid title past its due date

- **WHEN** a title was issued on 2025-03-01, was due on 2025-03-21 and is
  still unpaid
- **THEN** the customer has an overdue open title at the reference 2025-03-23
- **AND** has none at the reference 2025-03-21, the due date itself

#### Scenario: A payment after the reference is not seen

- **WHEN** the same title is paid on 2025-03-30
- **THEN** the customer still has an overdue open title at 2025-03-23 and none
  at 2025-03-30

### Requirement: Churn events found by the model and by the rule

A churn event SHALL be a customer reaching 90 days without an invoiced order at
day T, where T is the last purchase plus 90 days. An event is evaluated only
when T falls between the first validation reference plus 30 days and the end
of order coverage. The model SHALL count an event as found when it flagged the
customer HIGH at a validation reference on or after the last purchase and on or
before T−30. The warning is T minus the first HIGH reference after the last
purchase. The 60-day rule SHALL be evaluated on the same events: it fires on
day 61 without buying, so its warning is 29 days. The report SHALL show, for
each method, the events found, the share found, and the median warning in days.
It SHALL state whether the goal was met: the model found at least 70% of the
events at least 30 days ahead, with a share of correct flags not lower than the
rule's as counted by the PM (PM decision of 2026-12-08).

#### Scenario: Model flagged early enough

- **WHEN** a customer last bought on 2026-06-01, so T is 2026-08-30, and the
  model flagged the customer HIGH at the reference 2026-07-26 (35 days before
  T)
- **THEN** the event counts as found by the model with 35 days of warning

#### Scenario: Model flagged too late

- **WHEN** the first HIGH flag for the same customer is at the reference
  2026-08-09 (21 days before T)
- **THEN** the event does not count as found 30 days ahead
- **AND** it is reported among the events flagged before T with 21 days of
  warning

#### Scenario: The rule gives at most 29 days

- **WHEN** the same event is evaluated for the 60-day rule
- **THEN** the rule counts it as flagged with 29 days of warning and not as
  found 30 days ahead

#### Scenario: A customer who returns is not an event

- **WHEN** a customer last bought on 2026-06-01 and buys again on 2026-08-29
  (day 89)
- **THEN** no churn event is counted for that streak

### Requirement: False alarms of the model and of the rule

For each method the report SHALL show how many of the customers it flagged
really went 90 days without buying. A flag counts once per purchase streak,
when the method flags the customer at a validation reference while the
customer has fewer than 90 days without buying. A flagged streak counts as
correct when the customer reaches 90 days without buying. A streak whose
outcome falls after the end of order coverage SHALL be left out for both
methods.

#### Scenario: Flag followed by a purchase is a false alarm

- **WHEN** the model flags a customer HIGH at 40 days without buying and the
  customer buys again at day 70
- **THEN** the flag counts as a false alarm for the model
- **AND** the 60-day rule counts the same streak as a false alarm, because it
  fired on day 61

#### Scenario: Flag followed by 90 days without buying is correct

- **WHEN** a flagged customer reaches 90 days without buying within coverage
- **THEN** the flag counts as correct for the method that flagged it

#### Scenario: Flagging every customer is not rewarded

- **WHEN** every customer is flagged HIGH at every reference
- **THEN** the share of correct flags equals the share of streaks that reach
  90 days, not 100%

### Requirement: Risk bands of the early rule with payment and purchase signals

Every scored customer SHALL get exactly one band (ADR 0019):

- HIGH with 54 days or more without buying and at least one signal: a recent
  payment delay above the delay cut-off, an overdue open title, or days
  without buying more than the interval ratio cut-off times its usual purchase
  interval;
- MEDIUM with 54 days or more without buying otherwise, including a customer
  with no recent payment delay or fewer than two purchase days;
- LOW with fewer than 54 days without buying;
- HIGH with probability 1 for a customer already 90 days or more without
  buying (lost, RN-18), so it never leaves the risk list.

The 54 days SHALL be fixed by the goal: 90 − 30 − 6, the last weekly reference
that still warns 30 days ahead. The delay cut-off SHALL be given to training
as the team's choice, 2 days by default, and never chosen on validation. The
overdue open title and the interval ratio cut-off of 5 SHALL be fixed in the
code, as chosen once on the training Sundays only by the analysis recorded in
ADR 0019: among the combinations whose precision was at least the rule's in
both training halves, the one finding the most events 30 days ahead. The
`train` command SHALL keep that combination and SHALL NOT choose it again;
choosing it again on a retraining is a manual step recorded in a new ADR. The
probability of each band SHALL be its rate, on the training
Sundays, of reaching 90 days without buying. The cut-offs, the use of the
overdue open title, the number of titles of the delay, the band probabilities
and the model version SHALL be stored with the model and shown in the report.

#### Scenario: Band boundaries

- **WHEN** the delay cut-off is 2 days and the interval ratio cut-off is 5
- **THEN** 53 days with 9 days of delay is LOW, 54 days with 2.1 days is HIGH,
  54 days with 2 days is MEDIUM, 60 days with no delay is MEDIUM, 89 days with
  3 days is HIGH and 90 days with no delay is HIGH
- **AND** 54 days paying on time with an overdue open title is HIGH, 54 days
  paying on time with a usual interval of 10 days is HIGH (5.4 times), and 50
  days with the same interval is LOW

#### Scenario: Probability from the training rate of the band

- **WHEN** the training rates are 0.5 (HIGH), 0.2 (MEDIUM) and 0.01 (LOW)
- **THEN** a customer with 56 days and 6 days of delay has probability 0.5, one
  with 56 days paying on time 0.2, one with 56 days paying on time and an
  overdue open title 0.5, and one with 10 days 0.01
- **AND** a customer with 95 days without buying is HIGH with probability 1

#### Scenario: The delay cut-off is recorded as the team's choice

- **WHEN** training runs with a delay cut-off of 1 day
- **THEN** the model and the report store 1 day as the delay cut-off

### Requirement: Main reason in plain Portuguese

Each row SHALL carry a non-blank main reason in Portuguese with the customer's
own values (RN-20):

- HIGH, by the first signal met in this order:
  - payment delay: "Está há N dias sem comprar e pagou os últimos títulos com
    D dias de atraso, em média.", with D to one decimal and a comma;
  - overdue open title: "Está há N dias sem comprar e tem título vencido sem
    pagamento.";
  - usual interval: "Está há N dias sem comprar, R vezes o seu intervalo
    habitual de I dias.", with R to one decimal and a comma;
- MEDIUM: "Está há N dias sem comprar; costumava comprar a cada I dias.",
  where I is the median gap between its purchase days, rounded; without two
  purchase days, "Está há N dias sem comprar.";
- LOW: "Último pedido há N dias; costuma comprar a cada I dias.", or "Último
  pedido há N dias." without two purchase days;
- lost (90 days or more): "Está há N dias sem comprar e já passou do prazo de
  90 dias.".

One day SHALL read "1 dia".

#### Scenario: High-risk reason

- **WHEN** a HIGH customer has 56 days without buying and 6 days of recent
  delay
- **THEN** the reason is "Está há 56 dias sem comprar e pagou os últimos
  títulos com 6 dias de atraso, em média."

#### Scenario: High-risk reason from an overdue title

- **WHEN** a HIGH customer has 56 days without buying, pays on time and has an
  overdue open title
- **THEN** the reason is "Está há 56 dias sem comprar e tem título vencido sem
  pagamento."

#### Scenario: High-risk reason from the usual interval

- **WHEN** a HIGH customer has 56 days without buying, pays on time, has no
  overdue title and bought every 8 days
- **THEN** the reason is "Está há 56 dias sem comprar, 7 vezes o seu intervalo
  habitual de 8 dias."

#### Scenario: Medium-risk reason with the usual interval

- **WHEN** a MEDIUM customer has 56 days without buying and bought every 12
  days
- **THEN** the reason is "Está há 56 dias sem comprar; costumava comprar a
  cada 12 dias."

#### Scenario: Low-risk reason

- **WHEN** a LOW customer last bought 5 days ago and usually buys every 11.4
  days
- **THEN** the reason is "Último pedido há 5 dias; costuma comprar a cada 11
  dias."

#### Scenario: Lost customer

- **WHEN** a customer has 95 days without buying
- **THEN** the reason is "Está há 95 dias sem comprar e já passou do prazo de
  90 dias."

#### Scenario: Singular day

- **WHEN** a HIGH customer has 1 day of recent delay
- **THEN** the reason reads "com 1 dia de atraso"

### Requirement: Validation report for the homologation

The report SHALL show, on the validation Sundays and side by side:

- the model, the 60-day rule as counted by the PM (day 61, 29 days of
  warning), the 60-day rule on the same Sundays, and HIGH and MEDIUM together;
- for each: events found 30 days ahead, events flagged before T, median
  warning, flags, correct flags, precision and alerts per week;
- the manager's proposal, 54 days or more and a recent payment delay alone,
  with delay cut-offs of 1 and 2 days on training and on validation, stating
  that the choice between them does not come from training;
- the model and the rule on the training Sundays, on each half of them, and on
  each half of the validation period;
- a logistic regression and a gradient boosting on every #13 variable, each
  with its high cut-off chosen on the training Sundays as the threshold with
  the most events found 30 days ahead among those whose precision is at least
  the rule's, ties to the highest threshold, or else the highest precision.

The all-variable models SHALL never be written to the model artifact. The
report SHALL hold aggregates only.

#### Scenario: Report contents

- **WHEN** training runs
- **THEN** the report holds the model, both counts of the rule, HIGH and MEDIUM
  together, the delay-only proposal at 1 and 2 days on training and
  validation, both training halves, both validation halves, and both
  all-variable models with their cut-offs

#### Scenario: Cut-off of an all-variable model

- **WHEN** two thresholds find the same number of events 30 days ahead on
  training and both keep the precision at or above the rule's
- **THEN** the higher threshold becomes that model's high cut-off

### Requirement: Weekly scoring of active customers

The scoring command SHALL write one `ChurnRisk` row for each ACTIVE customer
with enough history. Each row carries:

- the probability between 0 and 1;
- the band;
- the main reason;
- the model version;
- `calculatedAt` equal to Monday 00:00 in Recife of the week it scores.

The days without buying, the recent payment delay, the overdue open title and
the usual purchase interval are calculated at the Sunday before.
BLOCKED and INACTIVE customers SHALL get no row. Earlier rows SHALL never be
changed or deleted.

#### Scenario: Active customers are scored

- **WHEN** the command runs on Wednesday 2026-12-09 for two ACTIVE customers
  with enough history and one INACTIVE customer
- **THEN** two rows are written with `calculatedAt` 2026-12-07T03:00:00Z and
  features at 2026-12-06
- **AND** each row has a band, a non-blank reason and the model version

#### Scenario: Same week runs twice

- **WHEN** the command runs again in the same week
- **THEN** no duplicate row is written, the earlier rows are unchanged, and the
  command succeeds

#### Scenario: A new week adds rows

- **WHEN** the command runs in the following week
- **THEN** new rows are added with the next Monday as `calculatedAt` and the
  previous rows remain

### Requirement: Customers without enough history

An ACTIVE customer SHALL have enough history when its first invoiced purchase
is at least 90 days before the scoring reference. A customer without enough
history SHALL get no row, never a LOW band. Its code SHALL appear in the log
with the reason.

#### Scenario: New customer is skipped

- **WHEN** an ACTIVE customer first bought 30 days before the reference
- **THEN** no row is written for it and the log names its code as skipped for
  insufficient history

#### Scenario: Customer that never bought is skipped

- **WHEN** an ACTIVE customer has no invoiced purchase
- **THEN** no row is written for it and the log names its code

### Requirement: Scoring only on complete purchase data

The scoring command SHALL refuse to write when the invoiced purchases are not
complete through the scoring reference. That is the case when the last
successful receivable sync without rejected records started on or before the
reference date in Recife. A refused run writes no row and exits with an
error.

#### Scenario: Receivables not synchronized after the reference

- **WHEN** the last clean receivable sync started on the Sunday being scored
- **THEN** the command writes nothing and exits with an error naming the
  coverage limit

### Requirement: Least-privilege scoring role

The scoring SHALL connect with a role that can only read `Customer`,
`LegacyOrderLine`, `Receivable` and `SyncRun` and insert into `ChurnRisk`.
The role script SHALL be idempotent.

#### Scenario: Scoring works with the role

- **WHEN** the command runs with the scoring role
- **THEN** it writes its `ChurnRisk` rows

#### Scenario: The role cannot change other data

- **WHEN** the scoring role tries to update or delete a `ChurnRisk` row or to
  write to `Customer`
- **THEN** the database refuses for lack of privilege

### Requirement: Weekly schedule inside the API

The API process SHALL start the scoring command:

- when it starts;
- then again 6 hours after each run ends;
- with `CHURN_DATABASE_URL` as the database connection.

Each week therefore gets its rows on the first successful run of the week. When
`CHURN_DATABASE_URL` is not set, the schedule SHALL log that it is disabled
and never run. A failed or refused run SHALL be logged and retried at the next
run without stopping the API. Runs SHALL never overlap, and creating the
application for tests SHALL never start the schedule.

#### Scenario: Disabled without a connection

- **WHEN** the API starts without `CHURN_DATABASE_URL`
- **THEN** the log says churn scoring is disabled and no command runs

#### Scenario: Failure does not stop the schedule

- **WHEN** a scoring run exits with an error
- **THEN** the failure is logged without secrets and the next run is armed

#### Scenario: Next run counts from the end

- **WHEN** a run ends
- **THEN** the next run starts 6 hours later and never while a run is in
  progress
