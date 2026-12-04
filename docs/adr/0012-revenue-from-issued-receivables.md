---
title: ADR-0012
status: proposed
date: 2026-12-04
owners: [Flávio Norberto Marques de Santana]
tags: [F13, US-013, F15, RN-09, RN-17, revenue, dashboard]
supersedes: null
superseded_by: null
---

# 0012: Revenue counts the receivables issued in the period, from the spreadsheets before 2026-10-01 and the ERP from then on

## Context

The sales dashboard (F13, US-013) compares the revenue of a week with the
previous week, by seller and by state. Later features need the same figure:
the month-over-month evolution (F15) and the churn variables of the model under
`ml/`. In the meeting of 2026-12-02, sales were defined as revenue, that is,
the receivables issued in the period (RN-17).

The portal stores receivables from two sources in one table. The ERP holds no
receivable issued before 2026-10-01, and the history load (ADR 0010) stores
only spreadsheet receivables issued before that day: a spreadsheet row whose
number the ERP holds is discarded, and an October row missing from the ERP is
left pending. Each receivable number is unique (ADR 0002). The cut date was a
private constant of the history load.

Without one stated rule, each consumer could sum the table differently and
show different revenue for the same period.

## Decision

Revenue of a period is the sum, in integer cents, of `amountCents` of the
receivables issued in that period, whatever their payment status:

- receivables with `source = ERP` count only when issued on or after
  2026-10-01 00:00 in `America/Recife`;
- receivables with `source = SPREADSHEET` count only when issued before it;
- each receivable number counts once.

The cut date is defined once, as `ERP_HISTORY_START` in
`src/shared/erp-history-start.ts`. The history load and every revenue query
import it. A period is compared with half-open bounds in Recife time.

Revenue is attributed to the customer's current seller and state. This rule is
to be confirmed with DistriLux on 2026-12-07.

This decision does not change credit: available credit and overdue amounts
still count only unpaid ERP receivables (ADR 0008).

## Consequences

### Positive

- The dashboard, F15, and the churn variables read the same revenue for the
  same period, across the ERP start date.
- The rule stays correct even if a spreadsheet row from October or an ERP row
  from before October is ever stored by mistake.
- The history load and the revenue queries cannot disagree on the cut date.

### Negative

- A spreadsheet receivable that is reversed after the load still counts. The
  load discards receivables that were already reversed, and the spreadsheets
  are read only once.
- Changing the attribution to the seller or state at issue time would need
  that history to be stored, which the portal does not keep today.
- The cut date is fixed; moving it requires a new decision and a reload of the
  history.

## Alternatives considered

### Sum both sources without a date cut

It gives the same number today only because of how the history load behaves.
A loading mistake would silently double or move revenue, and RN-17 names the
cut explicitly.

### Count orders instead of receivables

Portal orders exist only from the portal launch, and the legacy order lines
have no ERP counterpart after September 2026. Receivables cover the whole
period with one record and match the meeting decision.

### Count by due date or payment date

That measures cash flow, not sales. The meeting defined sales as receivables
issued in the period.

### Keep the cut date private to each module

Each consumer would repeat the constant, and the history load and the revenue
queries could drift apart.

## References

- [F13 change summary](../changes/f13-dashboard-indicators.md)
- [OpenSpec design, D3](../../openspec/changes/f13-dashboard-indicators/design.md)
- [Sales dashboard specification](../../openspec/changes/f13-dashboard-indicators/specs/sales-dashboard/spec.md)
- [ADR 0002: the ERP receivable number as the unique key](0002-base-data-model.md)
- [ADR 0008: shared credit and portfolio rules](0008-shared-credit-and-portfolio-rules.md)
- [ADR 0010: history load module](0010-history-load-module.md)
