---
title: Manager and finance see the whole team's orders, filtered by seller
date: 2026-12-10
owners: [thiagoac07]
tags: [f10, us-010, rn-08, orders, sprint-3]
related_specs: [openspec/changes/f10-team-orders/specs/order-tracking/spec.md]
related_adrs: [ADR-0008]
---

# Manager and finance see the whole team's orders, filtered by seller

Task #36 of the Sprint 3 release guide (F10, US-010, Could; PRD §4.2), due
2026-12-11. Paired with the web task that adds "Pedidos da equipe".

## Objective

The manager follows the team: she opens Pedidos and sees every seller's orders,
filtering by seller, customer, and status (US-010). PRD §4.2 also gives finance
"see all customers and orders". Today `GET /orders` returns to the manager only
the orders she created and refuses finance with 403.

## Scope

### Included

- `GET /orders` for MANAGER and FINANCE: every order, with the new filter
  `sellerUserId` (who created the order).
- `GET /orders/sellers`: the sellers that have orders, to build the filter.
- `GET /orders/:id` and the history readable by finance, read-only (already
  allowed by `order-access.ts`; proven by tests).
- Sellers keep exactly today's listing (own orders and their portfolio's).

### Out of scope / Non-goals

- The administrator listing orders (§4.2 gives no such access).
- Editing or sending another seller's order from the list.
- Exporting the list.
- The screen (paired web task).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Same order fields as today (`createdBy` is the seller column). Sellers list: `id`, `name`.                                                                                                                           |
| Uniqueness | Not applicable                                                                                                                                                                                                       |
| Listing    | Newest first, then highest id. Filters `sellerUserId` (positive integer), `customerCode`, `q`, `status`, combined; a seller's `sellerUserId` is ignored. Status: `TRACKED_ORDER_STATUSES` (includes #34's statuses). |
| Update     | Not applicable (finance never creates, edits, or sends: §4.2).                                                                                                                                                       |
| Deletion   | Not applicable                                                                                                                                                                                                       |
| Errors     | 400 invalid filter; 403 administrator.                                                                                                                                                                               |

## Acceptance criteria

- [ ] Given orders of three sellers, when the manager lists orders, then she
      sees all of them, newest first, each with its seller.
- [ ] Given finance, when it lists orders, then it sees the same orders and can
      read an order's detail (with `canEdit` false) and history.
- [ ] Given the seller filter, when the manager chooses one, then only that
      seller's orders come; combined with customer and status, only those
      matching all.
- [ ] Given a seller, when they list orders, then the result is the same as
      today and `sellerUserId` is ignored.
- [ ] Given the administrator, when it calls `GET /orders` or
      `GET /orders/sellers`, then it receives 403.

## Technical constraints

- Change in order tracking (service, repository, schema, route), without
  duplicating the portfolio rule (ADR-0008).
- Repository integration test with orders of different sellers
  (`order-tracking.repository.integration.test.ts`).

## Context and references

- PRD: US-010, RN-08, §4.2 (finance sees all customers and orders; cannot
  create orders). F09 (#10) built the list and the detail. 2026-12-08: finance
  joined this task in the PM's review against §4.2.

## Pending decisions

None.
