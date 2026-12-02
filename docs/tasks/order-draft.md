---
title: Order draft in the API - create the draft and edit its items
date: 2026-11-30
owners: [Thiago de Almeida Cardoso]
tags: [F05, US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12, orders]
related_specs:
  - openspec/changes/f05-order-draft/specs/order-draft/spec.md
  - openspec/changes/f05-order-model/specs/order-records/spec.md
  - openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md
related_adrs: [ADR-0007, ADR-0008]
---

# Order draft in the API - create the draft and edit its items

## Objective

The seller builds the order with ERP products and prices, saved as a draft,
with no typed price and no repeated item, and with the total always compared to
the available limit. The order model exists (F05 order model), but there is no
way to create a draft or change its items. F05 (US-005), sprint 2, 3 story
points.

## Scope

### Included

- `POST /orders {customerCode}`: creates a DRAFT order for an ACTIVE customer of
  the user's portfolio, with a status history entry. When the seller already has
  a draft for that customer, it returns the existing draft instead of creating
  another (as in the prototype).
- `POST /orders/:id/items {productCode, quantity}`: adds an item; a repeated
  product adds to the existing line.
- `PATCH /orders/:id/items/:productCode` and
  `DELETE /orders/:id/items/:productCode`.
- `GET /orders/:id`: items, subtotals, total, available limit, excess, and
  `updatedAt` (the auto-save time).

### Out of scope / Non-goals

- ERP check and blocking (task "Block orders above the limit or for customers
  who are not active", F06).
- Submission, listing, discounts, or manual prices (RN-05).
- Order deletion.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | `quantity`: integer from 1 to 9999. `unitPriceCents`: copied from the product's list price on every add or change. `subtotal = quantity × unitPriceCents`.                                                                                                         |
| Uniqueness | One line per product per order (RN-06); a repeated product adds to its line. At most 50 distinct items.                                                                                                                                                            |
| Listing    | Not applicable.                                                                                                                                                                                                                                                    |
| Update     | Only DRAFT or CREDIT_BLOCKED orders are editable; editing a CREDIT_BLOCKED order returns it to DRAFT with a history entry (complements RN-12). Only ACTIVE customers (RN-02) of the user's portfolio (customer task's portfolio rule, RN-08).                      |
| Deletion   | Item: physical. Order: out of scope.                                                                                                                                                                                                                               |
| Errors     | 400 invalid quantity; 401 without a session; 403 finance or admin creating an order, or a seller acting on another user's order; 404 unknown order, customer, product, or line; 409 order not editable; 422 customer not ACTIVE, inactive product, or a 51st item. |

## Acceptance criteria

- [x] Given an ACTIVE customer of the portfolio, when the seller creates the order, then the response is 201 with status DRAFT and one history entry.
- [x] Given a draft already open by the same seller for the customer, when the seller creates the order again, then the response is 200 with the existing draft and no new order is created.
- [x] Given a product already in the order, when it is added again with quantity 3, then the same line grows by 3.
- [x] Given 50 items, when a 51st product is added, then the response is 422 with the limit message.
- [x] Given quantity 0, negative, or decimal, when sent, then the response is 400.
- [x] Given any change, when the order is read, then the total, the available limit, and the excess are recalculated.
- [x] Given a finance user, when they try to create an order, then the response is 403.
- [x] Given a CREDIT_BLOCKED order of the seller for the customer, when the seller creates the order again, then the response is 200 with that order, and the first item change returns it to DRAFT. Added in the PR #13 review.
- [x] Given a seller's draft whose customer moved to another seller's portfolio, when the seller adds, changes, or removes an item, then the response is 403 and the order is unchanged; the seller can still read it. Added in the PR #13 review.

## Technical constraints

- Reuse the available-limit rule and the portfolio rule
  (`src/shared/customer-credit.ts`, `src/shared/customer-portfolio.ts`,
  ADR 0008).
- Unit tests for the rules and HTTP tests for every acceptance criterion.
- No migration: the F05 order model already has `Order`, `OrderItem`, and
  `OrderStatusHistory` (ADR 0007).
- Modules must not import other modules.

## Context and references

- PRD: US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12; PRD 4.2 (profiles).
- Depends on: "Calculate available credit and expose customer search and
  detail" (F04, `docs/tasks/customer-credit-api.md`); "Model the order and
  search active products" (F05, `docs/tasks/order-model.md`).
- Unblocks: "New order screen: build the items and show the limit block";
  "Send the order to the ERP without duplicating it and check the price";
  "My orders: API and screens with status history".
- OpenSpec change: `openspec/changes/f05-order-draft/`.

## Pending decisions

None. Returning a CREDIT_BLOCKED order to DRAFT on edit complements RN-12 and
is in the spec. Decided during the PR #13 review:

- Managers create drafts for any customer and read or change any order, because
  PRD 4.2 lets the sales manager do everything a seller can do, for every
  customer, except approve an order above the limit. A manager's draft is owned
  by the manager; its visibility in "My orders" is an open decision of that
  task.
- `POST /orders` reuses the user's CREDIT_BLOCKED order for the customer, so one
  draft stays in progress per user and customer.
- A seller can no longer change a draft whose customer left their portfolio;
  the ERP submission task checks the portfolio too.
- The 51st-item detail stays in Portuguese (`"O pedido pode ter no máximo 50
itens."`) as a user-facing message; every other order detail is in English.
