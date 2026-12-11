---
title: ADR-0020
status: proposed
date: 2026-12-10
owners: [thiagoac07]
tags: [f08, us-008, rn-02, rn-03, rn-04, rn-05, rn-07, rn-12, orders, finance]
supersedes: null
superseded_by: null
---

# 0020: Finance approval sends the order through the US-007 submission and skips only the credit limit

## Context

F08 (US-008) gives a credit-blocked order a way out: the seller or manager
forwards it to finance, and finance approves or refuses it. An approved order
must reach the ERP like any other order (US-007), with one ERP order at most
(RN-07, ADR-0011), while the credit guard (RN-03, ADR-0008) would block it
again. In the 2026-12-02 meeting DistriLux confirmed that only finance approves,
case by case, with no maximum amount. The decision touches two features (the
F06 credit guard and the F07 submission) and defines which business rules an
approval may bypass, so it must not be rediscovered by each later change.

## Decision

- Approval is a mode of the existing `OrderSubmissionService`: it reuses the
  ERP price lookup, the customer refresh, the price review, the acquisition,
  and the dispatch of US-007. Only finance may use it, only on an order in
  `AWAITING_FINANCE`.
- Approval skips **only** the credit-limit rule (RN-03). It still refuses an
  inactive customer (RN-02, 422), an inactive product (RN-04, 422), an
  unavailable ERP (422), and a changed ERP price (RN-05, price review confirmed
  with `priceReviewId`). It keeps the idempotency key and exact payload of
  ADR-0011 (RN-07).
- `AWAITING_FINANCE` → `APPROVED` and `APPROVED` → `SUBMITTING` commit in the
  same locked transaction, with `financeDecisionByUserId` and
  `financeDecisionAt`. Any stop before the acquisition leaves the order
  `AWAITING_FINANCE`; an approved order is never left unsent. Concurrent
  approvals serialize on the row lock and the second gets 409.
- The bypass extends to the replay of that approved send only: an order in
  `SUBMIT_ERROR` with its stored key and payload and a recorded finance
  decision is not blocked by credit on retry. An order that returned to
  `DRAFT` (ERP refusal) passes the credit rule again on its next send.
- Every step records from, to, user, time, and note in `OrderStatusHistory`
  (RN-12), with the real "from" of each step in a multi-step transaction.

## Consequences

### Positive

- One send path: RN-04, RN-05, and RN-07 are enforced in one place for sellers,
  managers, and finance.
- No `APPROVED` order without an ERP outcome; the history shows the approval
  and the send by the same finance user.
- A reopened draft cannot carry an old approval past the credit rule.

### Negative

- The approval call waits for the ERP like the seller's send, and can end in
  `SUBMIT_ERROR`; the seller then retries through `POST /orders/:id/submit`.
- `OrderSubmissionService` now has two modes; changes to the send must keep
  both in mind.
- An ERP refusal after approval sends the order back to `DRAFT`, so finance
  decides again if it is still above the limit.

## Alternatives considered

### A separate approval service calling the ERP client

It would duplicate the product, price, idempotency, and recovery rules of
US-007 and drift from ADR-0011. Not selected.

### Commit `APPROVED` first and send later

An approval could be left unsent and would need its own retry and recovery
rules. Not selected.

### Skip the credit rule for any order with a finance decision

A draft reopened after an ERP refusal could change its items and bypass RN-03
without finance seeing them. Not selected.

## References

- OpenSpec change `openspec/changes/f08-finance-approval/` (design D1–D3).
- `docs/changes/f08-finance-approval.md`.
- ADR-0008 (shared credit rule), ADR-0011 (persisted ERP submission identity).
- PRD US-008, RN-02, RN-03, RN-04, RN-05, RN-07, RN-12; DistriLux meeting of 2026-12-02.
