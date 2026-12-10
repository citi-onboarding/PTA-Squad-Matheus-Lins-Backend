---
title: Contract notices API and handling
date: 2026-12-09
owners: [thiagoac07]
tags: [f22, us-022, rn-11, contracts, sprint-3]
related_specs: [openspec/changes/f21-contracts/specs/supply-contracts/spec.md]
related_adrs: []
---

# Contract notices API and handling

Task #39 of the Sprint 3 release guide (F22, US-022, Should), due 2026-12-11.
Paired with the web task that adds the banner and the notices page.

## Objective

The manager only learns that a contract needs a notice by opening the contract
list and filtering it. F22 gives her a queue of the contracts whose notice is
due or overdue, and a way to mark each notice as handled, with who handled it
and when (US-022, RN-11). The web portal shows that queue as a banner on entry
and on a notices page.

## Scope

### Included

- A new `ContractNoticeHandling` model (`contractId`, `noticeDeadline`,
  `handledByUserId`, `handledAt`, `note`) in a new migration.
- `GET /contract-notices` and `POST /contract-notices/:contractId/handled` in
  the `contracts` module, with their OpenAPI contract.
- The queue: the contracts whose state is `NOTICE_DUE` or `NOTICE_OVERDUE`
  (the #21 `contractStatus`) without a handling for their current notice
  deadline, by the closest notice deadline.

### Out of scope / Non-goals

- The manager app (#43), which will read the same API.
- `EXPIRED` contracts in the queue.
- E-mail or push notifications.
- A history screen or route for handled notices.
- Undoing a handling, or editing a contract or its notice deadline.
- Changes to the #21 contract states, the 30-day window, or `noticeDeadline`.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `GET /contract-notices` → `{ items: [{ contractId, number, customerCode, customerName, endDate, noticeDeadline, status }] }`, where `status` is `NOTICE_DUE` or `NOTICE_OVERDUE` and the dates are `YYYY-MM-DD`. `POST /contract-notices/:contractId/handled` with `{ note? }` (optional, at most 500 characters; blank means no note) → 201 `{ handledBy: { id, name }, handledAt }` (ISO instant). |
| Uniqueness | One handling per contract and notice deadline. A handled notice leaves the queue; if the notice deadline changes, the notice returns.                                                                                                                                                                                                                                                                |
| Listing    | Only `NOTICE_DUE` and `NOTICE_OVERDUE` without a handling for the current deadline; ordered by `noticeDeadline` ascending, then by `number`. No filters, no pagination.                                                                                                                                                                                                                              |
| Update     | Not applicable: a handling is never changed.                                                                                                                                                                                                                                                                                                                                                         |
| Deletion   | Not applicable: a handling is never deleted.                                                                                                                                                                                                                                                                                                                                                         |
| Errors     | 401 without a session; 403 for any role but `MANAGER`; 400 for an invalid id or a note over 500 characters; 404 for an unknown contract; 409 when the notice is already handled or the contract is not in the queue (`ON_TIME` or `EXPIRED`). RFC 9457 problem details.                                                                                                                              |

## Acceptance criteria

- [ ] Given a contract whose notice deadline is in 20 days, when the manager
      reads the queue, then it lists the contract with `NOTICE_DUE` and its
      notice deadline (the portal shows the banner and "Avisar até [data]").
- [ ] Given contracts whose notice deadline is in 31, 30 and 0 days, when the
      manager reads the queue, then the 31-day contract is absent and the
      30-day and 0-day contracts are listed with `NOTICE_DUE`.
- [ ] Given a contract whose notice deadline passed before its end date, when
      the manager reads the queue, then it is listed with `NOTICE_OVERDUE`.
- [ ] Given a contract `ON_TIME` or `EXPIRED`, when the manager reads the
      queue, then it is absent; with no contract in the queue, the list is
      empty (the portal shows no banner).
- [ ] Given a notice in the queue, when the manager marks it as handled with or
      without a note, then the response is 201 with her name and the handling
      instant, and the contract leaves the queue.
- [ ] Given a handled notice, when the manager marks it again, then the
      response is 409.
- [ ] Given a contract `ON_TIME` or `EXPIRED`, when the manager marks it, then
      the response is 409; given an unknown contract, then 404.
- [ ] Given a note over 500 characters, when the manager marks a notice, then
      the response is 400 and nothing is stored.
- [ ] Given a handled notice whose notice deadline changes, when the manager
      reads the queue, then the contract is listed again.
- [ ] Given a seller, finance or administrator, when they call either route,
      then the response is 403 (the portal shows "Você não tem acesso a esta
      página").

## Technical constraints

- Reuse `contractStatus`, `noticeDeadline` and `recifeToday` from
  `contract-notice.ts`; do not duplicate the rule. Today is the Recife
  calendar date.
- Zod for input and response validation; the OpenAPI document is regenerated
  and checked.
- The new routes live in the `contracts` module; modules stay isolated.
- The migration only adds a table.
- Unit tests at the 31, 30 and 0-day borders; integration tests against
  PostgreSQL for the uniqueness and the repository.
- No new dependency.

## Context and references

- PRD: US-022, RN-11, section 10.1 (contracts and notices).
- #21 (`f21-contracts`): the contract model, `contractStatus`,
  `noticeDeadline`, and the manager-only routes.
- Unblocks the app's Avisos tab (#43), which uses the same API.

## Pending decisions

None. The task lists none; three details it leaves open were decided by the
task owner on 2026-12-09, when approving the plan:

- `handledBy` is `{ id, name }`, the shape of the contracts' `createdBy`.
- A note made only of spaces counts as no note.
- Handled notices are kept in the database and returned only in the 201
  response; no history screen or route.
