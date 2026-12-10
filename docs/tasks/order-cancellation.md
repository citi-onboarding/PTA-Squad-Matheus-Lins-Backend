---
title: Seller cancels a draft or credit-blocked order (Cancelled status)
date: 2026-12-10
owners: [thiagoac07]
tags: [f08, rn-12, us-006, us-008, us-009, orders, sprint-3]
related_specs:
  [
    openspec/changes/order-cancellation/specs/order-cancellation/spec.md,
    openspec/changes/order-cancellation/specs/order-tracking/spec.md,
  ]
related_adrs: [ADR-0007]
---

# Seller cancels a draft or credit-blocked order (Cancelled status)

Task #38 of the Sprint 3 release guide (F08, RN-12, DistriLux request of
2026-12-02), due 2026-12-11. Paired with the web task that adds the button,
the confirmation, and the "Cancelado" badge.

## Objective

In the 2026-12-02 meeting DistriLux answered that a credit-blocked order does
not expire: "the seller goes there and cancels it whenever they want". RN-12 has
no Cancelled status, and today the seller can only reopen the blocked order and
leave it idle as a draft. PM decision of 2026-12-08: add the Cancelled status.
The seller cancels an order that has not left yet (draft or credit-blocked); the
order is recorded as cancelled and leaves the order builder.

## Scope

### Included

- `CANCELLED` value in the `OrderStatus` enum, in a new migration.
- `POST /orders/:id/cancel` `{reason?}`: `DRAFT` or `CREDIT_BLOCKED` →
  `CANCELLED`, by the order's seller or the manager.
- `CANCELLED` in `TRACKED_ORDER_STATUSES`: it shows in Meus pedidos and in the
  status filter; who cancelled, when, and the reason come from the order
  history.
- The RN-12 text in the project docs and `docs/changes`.

### Out of scope / Non-goals

- Cancelling an order awaiting finance, submitting, sent to the ERP, or with a
  send error (it may already exist in the ERP).
- Cancelling in the ERP.
- Automatic cancellation by deadline (none exists, 2026-12-02 meeting).
- Reopening a cancelled order.
- The screens (paired web task).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `reason`: optional, at most 500 characters after trimming, kept as the history note (`OrderStatusHistory.note`).                                                                                                                 |
| Uniqueness | Not applicable                                                                                                                                                                                                                   |
| Listing    | `CANCELLED` is a tracked status: listed and filterable. A cancelled order is no longer the customer's draft: a new order for the same customer opens a new draft, and the PDF confirmation (#18) does not use the cancelled one. |
| Update     | `DRAFT` and `CREDIT_BLOCKED` → `CANCELLED`; `CANCELLED` is final. Who: the seller who created the order or the manager (access through `order-access.ts`).                                                                       |
| Deletion   | Not applicable (cancelling is a status, ADR-0007).                                                                                                                                                                               |
| Errors     | 400 reason too long; 403 role (finance, admin); 404 another seller's order; 409 status that does not allow cancelling (for example sent to the ERP, already cancelled).                                                          |

Numbers: a cancelled order enters no indicator (revenue comes from issued
receivables, RN-17). History: from, to, user, date, and the reason (RN-12).

## Acceptance criteria

- [ ] Given a credit-blocked order, when the seller cancels it, then the order is
      cancelled and the history shows who, when, and the reason.
- [ ] Given a draft order, when the seller cancels it, then the order is
      cancelled and a new order for the same customer starts empty.
- [ ] Given an order sent to the ERP or awaiting finance, when someone tries to
      cancel it, then they receive 409.
- [ ] Given Meus pedidos, when the seller filters by Cancelado, then they see
      only cancelled orders.
- [ ] Given a cancelled order, when someone tries to add an item or send it,
      then they receive 409.
- [ ] Given finance, when it calls `POST /orders/:id/cancel`, then it receives 403.

## Technical constraints

- Rules in the orders module, reusing the access check of `order-access.ts`.
- New migration for the enum value, without changing applied migrations.
- Backend integration tests.
- Task #34 (F08 finance approval, PR #38) also edits `TRACKED_ORDER_STATUSES`:
  this branch is cut from `feat/f08-finance-approval` so the list holds all
  statuses without a conflict.

## Context and references

- PRD: RN-12, US-006, US-008, US-009; PRD question 12.4 on blocked-order
  expiry.
- 2026-12-02 meeting (Sofia): a blocked order does not expire, stays blocked
  until the seller acts, and the seller cancels whenever they want.
- PM decision of 2026-12-08: add the Cancelled status to RN-12.
- Code: `orders.repository.ts` treats `DRAFT` and `CREDIT_BLOCKED` as the
  customer's draft.
- Depends on: Meus pedidos API and screens with status history (#10, done).

## Pending decisions

None. Communicate to DistriLux, in the group, that the Cancelled status entered
RN-12.
