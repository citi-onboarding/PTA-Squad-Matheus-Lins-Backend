---
title: Train and validate the churn model and record the weekly risk
date: 2026-12-08
owners: [thiagoac07]
tags: [f26, us-026, rn-18, rn-20, data, churn, sprint-3]
related_specs:
  [openspec/changes/f26-churn-features/specs/churn-training-data/spec.md]
related_adrs: [ADR-0001, ADR-0006, ADR-0012]
---

# Train and validate the churn model and record the weekly risk

Task #25 of the Sprint 3 release guide (F26, US-026), due 2026-12-11.

## Objective

The churn training dataset (#13, `ml/churn_features`) and the `ChurnRisk`
table (#24, ADR 0012) exist, but no model writes risk rows: the screens run on
`local-sample` data. Train a churn model on the cleaned history, validate it on
a period after training against the rule "more than 60 days without buying",
and record every week, for each active customer, the band, the main reason, and
the calculation date (US-026).

## Scope

### Included

- Training in Python under `ml/`, from the #13 feature dataset.
- Validation on a period after training: how many of the customers who went 90
  days without buying the model flagged as high risk at least 30 days ahead,
  compared with the rule "more than 60 days without buying" on the same period.
- Bands high, medium, and low, with cut-offs chosen on validation and recorded.
- A main reason in plain Portuguese from the feature that weighed most (for
  example "comprou 60% menos nos últimos 3 meses").
- A command that scores and writes `ChurnRisk` rows for every active customer,
  with `modelVersion` and `calculatedAt`.
- A weekly schedule for the scoring, and a backend ADR on where it runs and how
  it is scheduled.
- A validation report in `docs/data/` for the homologation.

### Out of scope / Non-goals

- API routes and screens (#24, #26, #27).
- Automatic retention actions (outside the PRD).
- Changes to the `ChurnRisk` columns or rules (ADR 0012) or to the #13 feature
  definitions.
- Demand forecasting.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `ChurnRisk`: `customerCode` (existing `Customer.code`), `calculatedAt`, `probability` (0 to 1), `band` (`HIGH`, `MEDIUM`, `LOW`), `mainReason` (Portuguese, not blank), `modelVersion` (ADR 0012).                                                                                                 |
| Uniqueness | One row per customer and `calculatedAt`; running again for the same reference instant creates no duplicate (the database rejects a repeated pair).                                                                                                                                                 |
| Listing    | Not applicable (no route).                                                                                                                                                                                                                                                                         |
| Update     | Append only: each run adds rows with a new `calculatedAt`; earlier rows are never changed or deleted (ADR 0012).                                                                                                                                                                                   |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                    |
| Errors     | A customer without enough history gets no row and is logged; it never gets a low band for lack of data. Target (RN-18): 90 days without an invoiced order, for every customer, construction companies included (confirmed 2026-12-02). Reading with a read-only role; writing only to `ChurnRisk`. |

Goal: find at least 70% of the customers who went 90 days without buying in
validation, 30 days ahead, and beat the 60-day rule. If not met, the report
shows the real number.

## Acceptance criteria

- [ ] Given the #13 dataset, when training runs, then the validation data come
      from a period after the training period.
- [ ] Given the trained model, when validation runs, then the report shows, for
      the model and for the 60-day rule on the same churn events, how many
      were found and with how many days of warning.
- [ ] Given the trained model, when validation runs, then the report shows, for
      the model and for the rule, how many of the customers flagged HIGH really
      went 90 days without buying.
- [ ] Given the scoring command, when it runs, then every active customer with
      enough history has a band, a reason, and a calculation date in
      `ChurnRisk`.
- [ ] Given a customer without enough history, when the command runs, then it
      gets no row and appears in the log.
- [ ] Given the same reference instant, when the command runs twice, then there
      are no duplicated rows.
- [ ] Given the schedule, when a week passes, then there is a new calculation
      with a visible date.

## Technical constraints

- pytest tests running in CI (the `ml` job created in #13).
- Read with a read-only role; write only to `ChurnRisk`.
- New libraries in `ml/requirements.txt` with a pinned version.
- The model never trains on client data committed to Git; `ml/data/raw/` stays
  ignored, and tests use synthetic data.
- The task text names "ADR 0013"; that number is taken on `main`, so the ADR
  takes the next free number (0018, see Decisions).

## Context and references

- PRD: US-026, RN-18, RN-20; the model quality KPI.
- #13: `docs/changes/f26-churn-features.md`, `ml/README.md` (feature
  dictionary, coverage rules; with the clean sync of 2026-12-01, August 2026 is
  the last reference month with 90 full days).
- #24: `ChurnRisk` table and ADR 0012.
- ADR 0001 (Python under `ml/`), ADR 0006 (how the ERP sync is scheduled today).

## Decisions

Resolved on 2026-12-08.

- [x] **How the goal is measured (option b, PM).** Per churn event: a customer
      reaches 90 days without buying at day T. The model finds the event when
      it flagged the customer HIGH at T−30 or earlier. The 60-day rule enters
      the same events with the warning it really gives, at most 29 days (it
      only fires on day 61). The report shows both side by side: how many
      events each one found and with how many days of warning.
- [x] **False alarms (PM addition).** The report also shows, for the model and
      for the rule, how many of the customers flagged HIGH really went 90 days
      without buying. Without it, flagging everyone would score 100%, and the
      60-day rule finds almost every churn because every customer that reaches
      90 days passed day 61. This is what makes "beat the rule" a real result.
      This is an internal decision of the PM on 2026-12-08: the PRD says what to
      measure, not how to count it. Because the client KPI owner (Fernanda) will
      see it in the homologation, the validation report in `docs/data/` opens
      with a short explanation in Portuguese of how the count was made (per
      event, up to 30 days before), why the 60-day rule shows at most 29 days of
      warning, and what the precision is and why it is there. The change
      document records it as the PM decision of 2026-12-08.
- [ ] **Where the weekly scoring runs (PM proposal, final confirmation
      pending).** The PM will close this with the team; the PM's proposal,
      followed by this change, is option b. Python goes into the API
      image and the API scheduler (the ADR 0006 pattern) starts the command:
      same network and secrets, nothing new to deploy. To contain the larger
      image, install only what the scoring uses, with the versions pinned in
      `ml/requirements.txt`, in a separate Dockerfile stage.
- [x] **ADR number.** ADR 0018 (PM): 0016 was used by #18 and 0017 by #28,
      merged first. ADR 0019 records the model revision of 2026-12-09, so
      #34 takes the next free number.
- [x] **Data for training.** The three client files are in the ignored
      `ml/data/raw/`; the history load and a receivable sync run against the
      local database only. No client data is committed or captured.
