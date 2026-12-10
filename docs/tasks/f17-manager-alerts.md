---
title: Manager alerts
date: 2026-12-10
owners: []
tags: [f17, us-017, sprint-3]
related_specs: [finance-approval, contract-notices]
related_adrs: [ADR-0020]
---

# Manager alerts

## Objective

Deliver Sprint 3 task #43 (F17, US-017) so the manager can see actionable
contract notices and orders awaiting finance for more than one business day
in the mobile Alerts tab. Target delivery is 2026-12-11.

## Scope

### Included

- Backend `GET /alerts/awaiting-finance` for the manager.
- Mobile integration of finance alerts and the existing contract notices feed.
  Task #27 provides the signed-in tab. Its content is still a placeholder.

### Out of scope / Non-goals

Approval and refusal in the app, holidays, finance workflow changes, contract notice API changes, ERP calls, migrations,
and work on task #29.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | The finance response is `{ items: [{ orderId, customerName, sellerName, totalCents, forwardedAt, businessDaysWaiting }] }`. Amounts use integer cents (RN-13), `forwardedAt` is an ISO timestamp, and `businessDaysWaiting` counts completed business days. Contract notices provide customer, deadline, and status (RN-11).                                                              |
| Uniqueness | One finance alert per qualifying order. Age starts at the latest recorded transition into `AWAITING_FINANCE` (RN-12).                                                                                                                                                                                                                                                                     |
| Listing    | Consider orders currently awaiting finance across portfolios. Include only those beyond one business day. Use Monday through Friday in America/Recife. A weekday forward qualifies strictly after the same local time on the next business day. A weekend forward starts aging Monday at 00:00 local time. A missing entry has no accrued wait, consistent with task #34, and is omitted. |
| Update     | Not applicable.                                                                                                                                                                                                                                                                                                                                                                           |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                           |
| Errors     | Finance alerts return 401 without a valid session and 403 for authenticated non-managers (RN-08).                                                                                                                                                                                                                                                                                         |

## Acceptance criteria

- [ ] Given actionable contract notices, when the manager opens Alerts, then each notice shows its customer, deadline, and status using the task #39 feed.
- [ ] Given an order awaiting finance for more than one business day, when the manager opens Alerts, then the order shows its customer, seller, and total in Brazilian reais.
- [ ] Given an order that left the finance queue or has waited at most one business day since its latest entry, when the manager requests finance alerts, then that order is absent.
- [ ] Given an unauthenticated caller or an authenticated caller outside the manager role, when they request finance alerts, then the API returns 401 or 403 respectively.

- [ ] Given a Friday 15:00 forward, when the manager requests alerts over the weekend or on Monday at 15:00 Recife time, then the order is absent. After Monday 15:00, it is returned.
- [ ] Given an order forwarded over the weekend, when the manager requests alerts on Monday or at Tuesday 00:00 Recife time, then the order is absent. After Tuesday 00:00, it is returned.
- [ ] Given no orders with enough recorded wait, when the manager requests alerts, then the API returns 200 with `{ items: [] }`.

## Technical constraints

- Reuse the finance history and the shared role middleware. Publish the same Zod response contract through OpenAPI.
- Keep the finance queue restricted to FINANCE and the contract notice API compatible with its existing consumers.
- Keep the business-day rule in the backend with a deterministic clock in tests.

## Context and references

- Original Sprint 3 task #43 card supplied by the task owner.
- PRD US-017 and RN-08, RN-11, RN-12, RN-13.
- Finance approval task #34 (F08, US-008), backend PR #38.
- Contract notices task #39 (F22, US-022), backend PR #33.
- Manager indicators task #27 (F16, US-016), mobile PR #8.

## Pending decisions

None.
