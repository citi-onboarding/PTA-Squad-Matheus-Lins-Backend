---
title: ADR-0019
status: accepted
date: 2026-12-09
owners: [thiagoac07]
tags: [churn, f26, us-026, rn-18, rn-20, ml]
supersedes: null
superseded_by: null
---

# 0019: The churn model is an early rule on days without buying with payment and purchase signals

## Context

- **The goal (PRD §3.3, US-026).** Find at least 70% of the customers who
  reach 90 days without buying in the validation period, at least 30 days
  ahead, with a precision not lower than the rule "more than 60 days without
  buying".
- **The trap in the goal.** A customer becomes an event at day T, 90 days after
  the last purchase. Warning 30 days before T means warning with at most 60
  days without buying. With a weekly calculation, every customer passes
  exactly one Sunday with 54 to 60 days without buying: that Sunday is the
  whole decision. The 60-day rule fires on day 61, one week late by
  construction.
- **The first #25 model failed by design.** An L2 logistic regression on all
  #13 variables learned mostly "days without buying". With the cut-off chosen
  for precision, it flagged customers too late: 0 of 9 events found 30 days
  ahead, 13.8% precision against the rule's 24.4%.
- **The correction (manager's analysis of 2026-12-09).** Among customers with
  54 to 60 days without buying, those who paid late come back less often (PRD
  §2.4: "compra menos vezes e atrasa mais os pagamentos"). The manager asked
  for:
  1. the recent payment delay, the mean days late of the last 10 titles paid
     up to the calculation Sunday;
  2. the proposal (54 days or more and delay above 2 days) on the #25
     validation period, side by side with the rule;
  3. the 1-day cut-off as well, stating that the choice between 1 and 2 days
     does not come from training;
  4. a record that the all-variable model was tested and why it lost.
- **The proposal alone misses the goal on the #25 period:** 5 of 9 (56%) at
  2 days and 6 of 9 (67%) at 1 day. Two more signals, both from data the
  portal already holds, describe the customers it misses:
  - an **overdue open title**: a customer who paid on time until now but has a
    title past its due date and unpaid on the Sunday;
  - the **usual purchase interval**: a frequent buyer who stops, for example a
    customer who bought every 10 days and has 54 days without buying.
- **The combination was chosen on training only.** Training was extended to
  every Sunday before the validation month (2025-03-02 to 2026-04-26, seeing
  nothing after 2026-04-30, 30 events). A combination was eligible only if its
  precision was at least the rule's in **both** halves of training. Among the
  eligible ones, the one finding the most events 30 days ahead won:

  | Combination (54 days or more and …)   |     Training found | Precision | 1st half (rule)   | 2nd half (rule)   | Stable  |
  | ------------------------------------- | -----------------: | --------: | ----------------- | ----------------- | :-----: |
  | delay above 2 days (the proposal)     |     15 of 30 (50%) |     48.6% | 42.9% (34.0%)     | 53.3% (36.1%)     |   yes   |
  | overdue open title                    |     11 of 30 (37%) |     65.0% | 60.0% (34.0%)     | 70.0% (36.1%)     |   yes   |
  | delay above 2 days or overdue         |     17 of 30 (57%) |     48.6% | 42.9% (34.0%)     | 53.3% (36.1%)     |   yes   |
  | delay above 1 day or overdue          |     19 of 30 (63%) |     42.2% | 43.5% (34.0%)     | 39.1% (36.1%)     |   yes   |
  | delay above 0 days or overdue         |     24 of 30 (80%) |     33.8% | 36.4% (34.0%)     | 30.8% (36.1%)     |   no    |
  | more than 3 times the usual interval  |     20 of 30 (67%) |     31.3% | 34.1% (34.0%)     | 27.9% (36.1%)     |   no    |
  | more than 4 times the usual interval  |     16 of 30 (53%) |     35.4% | 40.6% (34.0%)     | 29.4% (36.1%)     |   no    |
  | delay above 2 days or 5 times         |     20 of 30 (67%) |     39.1% | 38.9% (34.0%)     | 36.7% (36.1%)     |   yes   |
  | **delay above 2, overdue or 5 times** | **22 of 30 (73%)** | **39.1%** | **38.9% (34.0%)** | **36.7% (36.1%)** | **yes** |
  | delay above 2, overdue or 4 times     |     25 of 30 (83%) |     37.3% | 39.5% (34.0%)     | 33.3% (36.1%)     |   no    |
  | delay above 1, overdue or 5 times     |     23 of 30 (77%) |     36.6% | 37.8% (34.0%)     | 33.3% (36.1%)     |   no    |

- **Measured on the #25 validation period** (history load and ERP sync of
  2026-12-09; validation Sundays 2026-05-03 to 2026-12-06, 9 events):

  | Method                                        | Found 30 days ahead | Precision | Alerts per week | Median warning |
  | --------------------------------------------- | ------------------: | --------: | --------------: | -------------: |
  | **Model: delay above 2, overdue or 5 times**  |    **7 of 9 (78%)** | **28.6%** |         **3.9** |        32 days |
  | Rule "more than 60 days" (PM count, daily)    |         0 of 9 (0%) |     24.4% |               — |        29 days |
  | Rule "more than 60 days" (weekly Sundays)     |         0 of 9 (0%) |     28.6% |             3.2 |        28 days |
  | 54 days or more, no filter (HIGH + MEDIUM)    |       9 of 9 (100%) |     23.1% |             5.1 |        35 days |
  | Proposal: delay above 2 days alone            |        5 of 9 (56%) |     34.8% |             2.4 |        36 days |
  | Proposal: delay above 1 day alone             |        6 of 9 (67%) |     29.0% |             3.2 |        34 days |
  | Logistic regression, all variables (training) |        2 of 9 (22%) |      7.2% |             8.1 |      42.5 days |
  | Gradient boosting, all variables (training)   |        2 of 9 (22%) |     21.9% |             2.0 |        11 days |

- **Training does not decide between 1 and 2 days** for the proposal: 1 day
  finds 17 of 30 (57%) at 42.2%, 2 days finds 15 of 30 (50%) at 48.6%. One
  wins on events, the other on precision.
- **Conflict with the task text.** Task #25 says the cut-offs are chosen on
  validation. The correction says that choosing on validation fits the test.
  The correction is newer and corrects the task, so it prevails.

## Decision

- **Bands (RN-20), applied in plain Python at scoring:**
  - **HIGH:** 54 days or more without buying and at least one signal:
    - a recent payment delay above 2 days;
    - an overdue open title (issued by the Sunday, due before it and not paid
      by it);
    - days without buying above 5 times the usual purchase interval (the
      median gap between its purchase days).
  - **MEDIUM:** 54 days or more without buying otherwise.
  - **LOW:** fewer than 54 days without buying.
  - **Already lost (RN-18):** a customer with 90 days or more without buying
    stays HIGH with probability 1, so it never leaves the manager's list. It
    is left out of every validation count, which measures predictions only.
- **54 days is derived from the PRD, not from the data:** 90 − 30 − 6, the last
  weekly reference that still warns 30 days ahead.
- **2 days is a team choice**, kept from the proposal: training does not
  decide between 1 and 2 days. `--delay-cutoff` keeps the choice explicit.
- **The overdue title and the 5 times come from training only**, by the
  stability criterion above, before validation was measured for this
  combination. The search ran once, outside the `train` command; the code
  fixes its result and `train` only recomputes the band probabilities.
- **Trained parts.** The probability of each band is its rate of reaching 90
  days on the training Sundays (HIGH 39.1%, MEDIUM 15.4%, LOW 1.2%). The model
  version is `churn-signals-<training date>`.
- **Reasons (RN-20).** HIGH names its first signal, in this order:
  - delay: "Está há 56 dias sem comprar e pagou os últimos títulos com 6 dias
    de atraso, em média."
  - overdue title: "Está há 56 dias sem comprar e tem título vencido sem
    pagamento."
  - usual interval: "Está há 56 dias sem comprar, 7 vezes o seu intervalo
    habitual de 8 dias."
  - MEDIUM: "Está há 56 dias sem comprar; costumava comprar a cada 12 dias."
  - LOW: "Último pedido há 5 dias; costuma comprar a cada 11 dias."
  - Lost: "Está há 95 dias sem comprar e já passou do prazo de 90 dias."
- **The all-variable models stay in training only**, as a comparison in the
  report, with their high cut-off chosen on the training Sundays against the
  rule. They are never written to `model.json`.
- **The goal is reported as met** on the #25 validation period: 78% of the
  events 30 days ahead, with 28.6% precision against 24.4% for the rule as
  counted by the PM.
- **Preserved:** the `ChurnRisk` contract (ADR 0012), the weekly schedule and
  the scoring role (ADR 0018), the #13 feature definitions, and the event and
  precision counting decided by the PM on 2026-12-08.

## Consequences

### Positive

- The model meets the goal on the #25 period: 7 events found 30 days ahead
  against 0 for the rule, with higher precision than the rule as counted by
  the PM.
- Every HIGH reads as its reason: late payer, open overdue title, or a
  frequent buyer who stopped. The seller knows what to ask.
- HIGH + MEDIUM together warn every event 30 days ahead.
- Scoring stays plain Python with no new dependency in the API image.

### Negative

- **Few events.** 9 validation events: each weighs 11 points. The result shows
  a direction, not a guarantee.
- **Tie under the weekly count.** Counted on the same Sundays, the rule also
  has 28.6% precision. The goal asks for "not lower", so a tie meets it, but
  the model does not beat the rule on precision under that count.
- **More alerts:** 3.9 per week, against 2.4 for the delay alone.
- **Second look at validation.** The #25 validation period had already been
  measured for the delay-only proposal. The combination was chosen on
  training only, but its validation result carries less guarantee than a
  first look.
- **The combination search is not in the code.** The table above cannot be
  regenerated by `train`, and a retraining keeps the overdue title and the 5
  times. Choosing again is a manual step, recorded as debt (PM decision of
  2026-12-10).
- **First half of validation.** In references 2026-05-03 to 2026-08-16 the
  model's precision (27.6%) is below the rule's (29.2%); in the second half it
  is above (35.3% against 17.6%).

## Alternatives considered

### Keep the delay alone (the manager's proposal)

Higher precision (34.8%) and fewer alerts (2.4 per week), but 5 of 9 (56%):
it misses the goal. Kept in the report for comparison.

### Delay above 1 day alone

6 of 9 (67%) at 29.0%: still below the goal, and choosing it because it
scores better on validation would fit the test.

### Wider combinations (delay above 0 days, 3 or 4 times the interval)

They find more events on training but lose precision to the rule in one of
the training halves. Rejected by the stability criterion.

### Logistic regression or gradient boosting on all variables

Both learned mostly days without buying, which is nearly the same for every
customer in the 54-to-60-day week. With the cut-off chosen on training they
find 2 of 9, at 7.2% and 21.9% precision. Rejected.

### Early rule without a filter (54 days or more)

Finds every event (9 of 9) but with 23.1% precision, below the rule, and 5.1
alerts per week. Kept as the MEDIUM band, not as HIGH.

## References

- PRD v1.1: §2.4, §3.3 (churn model KPI), US-026, RN-18, RN-20.
- Manager's analysis "#25 Churn: análise alternativa com os dados do desafio"
  (2026-12-09).
- Validation report: [docs/data/churn-model-validation.md](../data/churn-model-validation.md).
- OpenSpec change: `openspec/changes/f26-churn-model/`.
- ADR 0012 (`ChurnRisk` contract), ADR 0018 (weekly scoring in the API).
