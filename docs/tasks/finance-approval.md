---
title: Credit-blocked order goes to finance - forward, queue, approve and refuse
date: 2026-12-10
owners: [thiagoac07]
tags:
  [f08, us-008, rn-02, rn-03, rn-05, rn-07, rn-12, orders, finance, sprint-3]
related_specs:
  [
    openspec/changes/f08-finance-approval/specs/finance-approval/spec.md,
    openspec/changes/f08-finance-approval/specs/order-tracking/spec.md,
  ]
related_adrs: [ADR-0008, ADR-0011, ADR-0020]
---

# Credit-blocked order goes to finance - forward, queue, approve and refuse

Task #34 of the Sprint 3 release guide (F08, US-008, Could), due 2026-12-11.
Unblocks the finance screens (#35).

## Objective

Give the credit-blocked order a way out: the seller forwards it to finance with
a justification, finance sees the queue and approves or refuses it. Approved,
the order goes to the ERP through the US-007 send, with no duplicate (RN-03,
RN-07, RN-12). `OrderStatus` already has `AWAITING_FINANCE`, `APPROVED`, and
`REJECTED`, but no route reaches them.

## Scope

### Included

- `POST /orders/:id/forward-to-finance` `{justification}`: `CREDIT_BLOCKED` →
  `AWAITING_FINANCE`, by the order's seller or the manager.
- `GET /finance/queue`: orders `AWAITING_FINANCE`, finance only, with customer,
  seller, total, current available limit, excess, and justification.
- `POST /orders/:id/finance-approval`: `AWAITING_FINANCE` → `APPROVED` and, in
  the same call, the ERP send through the existing submission service
  (`APPROVED` → `SUBMITTING` → `SENT_TO_ERP` or `SUBMIT_ERROR`).
- `POST /orders/:id/finance-refusal` `{reason}`: `AWAITING_FINANCE` →
  `REJECTED`.
- `GET /orders` and `GET /orders/:id` show and filter `AWAITING_FINANCE`,
  `APPROVED`, and `REJECTED`, with the justification and the refusal reason in
  the detail.
- New migration on `Order`: `forwardJustification`, `refusalReason`,
  `financeDecisionByUserId`, `financeDecisionAt`.
- Backend ADR: how the approved send skips the limit rule and what is still
  checked.

### Out of scope / Non-goals

- Screens (#35).
- Expiring a blocked order that was not forwarded: it does not expire
  (2026-12-02 meeting).
- A maximum approval amount or approval by more than one person: neither exists
  (2026-12-02 meeting).
- Seller cancellation of a blocked order: DistriLux said the seller cancels when
  they want, but RN-12 has no Cancelled status; PM decision, outside this task.
- E-mail or push notification: the seller sees the decision on the order.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `justification` and `reason`: required, 1 to 500 characters after trimming. The justification is kept on the order and as the history note; so is the reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Uniqueness | Not applicable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Listing    | The queue lists every `AWAITING_FINANCE` order, oldest forward first. The order listing accepts the three finance statuses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Update     | Forward only from `CREDIT_BLOCKED`. Approve only by FINANCE (today only Sérgio approves), no maximum: case by case. Approval skips only the limit rule (RN-03); it still checks the active customer in the ERP (RN-02), the active product and the send-time price (RN-04, RN-05). A changed price returns the US-007 price review, confirmed with `priceReviewId`. Same submission key and duplicate protection (RN-07, ADR 0011); a retry after `SUBMIT_ERROR` (`POST /orders/:id/submit`) is not blocked by credit because `financeDecisionAt` is set. Refuse only by FINANCE; `REJECTED` is final. A blocked order that is not forwarded stays `CREDIT_BLOCKED` until the seller acts. `AWAITING_FINANCE`, `APPROVED`, and `REJECTED` accept no item change. Every change records from, to, user, time, and the note in `OrderStatusHistory` (RN-12). |
| Deletion   | Not applicable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Errors     | 400 for an empty or too long justification or reason; 403 for the wrong role; 404 for another seller's order; 409 for a status that does not allow the action (for example approving an order that is not awaiting, or approving twice); 422 for a customer no longer active.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Acceptance criteria

- [x] Given a credit-blocked order, when the seller forwards it with a
      justification, then the order is awaiting finance and the history shows the
      justification, who, and when.
- [x] Given the queue, when finance opens it, then it shows the customer, seller,
      total, available limit, excess, and justification of each awaiting order.
- [x] Given an awaiting order, when finance approves it, then the order goes to
      the ERP through the same send, is sent to the ERP with the ERP number, and
      the history shows the approval.
- [x] Given two approvals of the same order in a row, when they finish, then a
      single ERP order exists and the second receives 409.
- [x] Given an approved order that failed with a send error, when the seller
      retries, then the send is not blocked by credit.
- [x] Given an awaiting order, when finance refuses it with a reason, then the
      order is refused and the seller sees the reason in the detail.
- [x] Given a seller or the manager, when they call the queue, approve, or
      refuse, then they receive 403.

## Technical constraints

- Send through the existing `order-submission.service`, without duplicating
  rules (ADR 0011); limit through the shared rule (`src/shared/customer-credit.ts`,
  ADR 0008).
- New migration, no change to applied migrations.
- Integration tests of the whole flow with the simulated ERP, as in the F07
  tests.
- ADR: the next free backend number (0016 was used by #18; 0018 and 0019 by the
  F26 churn model, #31), so 0020.

## Context and references

- PRD: US-008, RN-02, RN-03, RN-05, RN-07, RN-12; prototype: finance queue and
  the detail of a credit-blocked order.
- Code: `OrderStatus` already has `AWAITING_FINANCE`, `APPROVED`, and
  `REJECTED`; `OrderStatusHistory` already has `note`.
- 2026-12-02 meeting with DistriLux (Sofia), answering the PRD 12.4 questions:
  only Sérgio approves orders above the limit, with no maximum, case by case;
  without him the order waits. A blocked order that is not forwarded does not
  expire: it stays blocked until the seller acts.
- Depends on: send to the ERP without duplicating (#8, Sprint 2, done).
  Unblocks: finance screen and forward to finance (#35).

## Pending decisions

None. Who approves, the maximum amount, and expiry were answered in the
2026-12-02 meeting. One gap found while planning, resolved by the task owner on
2026-12-10 (design D3): an ERP refusal returns an approved order to `DRAFT`
(F07); the credit bypass applies only to the replay of the approved send (same
key and items), so a reopened draft passes the credit rule again.

The PM accepted design D3 on 2026-12-10.
