## Purpose

Trains and validates the DistriLux churn model against the 60-day rule and
records, every week, the churn risk band, probability and main reason of each
active customer in the portal database (US-026, RN-18, RN-20).

## ADDED Requirements

### Requirement: Chronological training and validation

The training command SHALL fit the model only on the training rows of the #13
dataset. Those rows are labelled up to the day before the validation month,
and no label depends on events from validation onward. It SHALL evaluate the
model only at weekly references, each one a Sunday in Recife, from the first
day of the validation month onward. The command SHALL refuse coverage that
leaves either side empty, and an order coverage end after the last day with
complete invoiced purchases: the day before the last successful receivable
sync without rejected records, as in the #13 export.

#### Scenario: Validation comes after training

- **WHEN** training runs with validation month 2026-05 on data covered through
  2026-11-30
- **THEN** every training row has a reference whose 90-day horizon ends before
  2026-05-01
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
rule's (PM decision of 2026-12-08).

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

### Requirement: Risk bands with recorded cut-offs

Every scored customer SHALL get exactly one band from its probability:

- HIGH at or above the high cut-off;
- MEDIUM at or above the medium cut-off;
- LOW below it.

Training SHALL choose the high cut-off on validation. It is the threshold with
the most events found 30 days ahead among those whose share of correct flags is
at least the rule's. Ties go to the highest threshold. When no threshold
matches the rule's share, it is the threshold with the highest share of correct
flags. The medium cut-off SHALL be the training churn rate, capped at the high
cut-off. Both cut-offs and the model version SHALL be stored with the model and
shown in the report. The report SHALL also list every candidate high cut-off
with the events it finds 30 days ahead and its share of correct flags, so the
cost of reaching the goal is visible.

#### Scenario: Band boundaries

- **WHEN** the cut-offs are 0.60 (high) and 0.30 (medium)
- **THEN** probabilities 0.60, 0.59, 0.30 and 0.29 get HIGH, MEDIUM, MEDIUM and
  LOW

#### Scenario: Cut-off chosen against the rule

- **WHEN** two thresholds find the same number of events 30 days ahead and both
  keep the share of correct flags at or above the rule's
- **THEN** the higher threshold becomes the high cut-off

#### Scenario: Candidate cut-offs are listed

- **WHEN** training runs
- **THEN** the report lists every candidate high cut-off with its events found
  30 days ahead and its share of correct flags
- **AND** the chosen high cut-off is among them

### Requirement: Main reason in plain Portuguese

Each row SHALL carry a non-blank main reason in Portuguese that states the
customer's own value for the variable that weighed most toward its band, among
the variables whose value reads in the band's direction:

- toward risk (HIGH and MEDIUM): more days without buying than usual, fewer
  orders or less value than usual, a fall in purchases, or payment delays above
  usual;
- against risk (LOW): a more recent order than usual, more orders or more value
  than usual, or a rise in purchases. Payment delays SHALL never be a LOW
  reason.

"Usual" is the training average. A variable without a value, or whose value
reads the other way, SHALL never be the reason. When no variable qualifies, the
reason SHALL be the days since the last order.

#### Scenario: Drop in purchases

- **WHEN** the largest contribution toward risk is the 3-month value change of
  −60%
- **THEN** the reason is "Comprou 60% menos nos últimos 3 meses."

#### Scenario: Recent purchase protects a low-risk customer

- **WHEN** a LOW customer's largest contribution against risk is a last
  purchase 5 days ago
- **THEN** the reason is "Último pedido há 5 dias."

#### Scenario: Missing variable is never the reason

- **WHEN** a customer has no paid title in the last 12 months
- **THEN** no payment variable is chosen as its reason

#### Scenario: A rise in purchases is never a high-risk reason

- **WHEN** a HIGH customer's largest contribution toward risk is a 6-month
  change of +414%, and the customer made 8 orders in 12 months, fewer than
  usual
- **THEN** the reason is "Fez 8 pedidos nos últimos 12 meses."

#### Scenario: A late payment is never a low-risk reason

- **WHEN** a LOW customer's largest contribution against risk is a maximum
  delay of 7 days, and the customer made 30 orders in 12 months, more than
  usual
- **THEN** the reason is "Fez 30 pedidos nos últimos 12 meses."

#### Scenario: Days since the last order when nothing qualifies

- **WHEN** no variable of a HIGH customer reads toward risk and its last order
  was 10 days ago
- **THEN** the reason is "Último pedido há 10 dias."

### Requirement: Weekly scoring of active customers

The scoring command SHALL write one `ChurnRisk` row for each ACTIVE customer
with enough history. Each row carries:

- the probability between 0 and 1;
- the band;
- the main reason;
- the model version;
- `calculatedAt` equal to Monday 00:00 in Recife of the week it scores.

The features are calculated at the Sunday before, using the #13 definitions.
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
