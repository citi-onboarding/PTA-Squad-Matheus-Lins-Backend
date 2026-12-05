---
title: Order tracking API (F09)
date: 2026-12-03
owners: [thiagoac07]
tags: [f09, us-009, orders, rn-08, rn-12]
related_specs:
  [openspec/changes/f09-order-tracking/specs/order-tracking/spec.md]
related_adrs: []
---

# Order tracking API (F09)

## Objective

A seller must answer a customer about an order without calling anyone (US-009,
EP-04). Today the API has no order listing and no status-history read, and
`GET /orders/:id` lets a seller read only the orders they created. This task
adds the listing and the history and widens order reads so that a seller also
sees the orders of their own portfolio created by someone else, such as the
manager.

## Scope

### Included

- `GET /orders?q=&status=&customerCode=`: the orders the user may list, newest
  `createdAt` first, each with customer code and name, creation date, total,
  status, ERP number, source, and creator (id and name).
  - `q` matches part of the customer's name or code, case-insensitively.
  - `status` filters by one status; `customerCode` filters by one customer.
- `GET /orders/:id`: a seller also reads orders of customers in their own
  portfolio created by someone else. The response adds customer name, source,
  ERP number, creator, creation date, and `canEdit`.
- `GET /orders/:id/history`: every status change, oldest first, with from, to,
  user (id and name), date and time, and note.

### Out of scope / Non-goals

- A manager or finance listing of every order (US-010, Could).
- Pagination.
- Any change to who may edit or submit an order (F05, F07 rules stay as they are).
- Order submission or price review on screen (card "Envio do pedido na tela").
- The portal screens (web repository, same feature).
- Legacy orders from the spreadsheets (backend PR #17); they are listed only if
  that change stores them as orders the rules below reach.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | List item: `id`, `customerCode`, `customerName`, `createdAt` (ISO), `totalCents`, `status`, `erpOrderNumber` (int or null), `source` (`PORTAL` or `PDF`), `createdBy { id, name }`. Detail adds `customerName`, `source`, `erpOrderNumber`, `createdAt`, `createdBy`, `canEdit` to the current fields. History entry: `from` (status or null), `to`, `at` (ISO), `user { id, name }` or null, `note` or null.                                                                                                                                                                                          |
| Uniqueness | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Listing    | Seller: orders they created plus orders of customers whose `sellerCode` equals the seller's (decided 2026-12-02, option B). Manager: orders she created (provisional decision 2026-12-03; US-010 is out of scope). Finance and admin: 403. Order: `createdAt` descending, then `id` descending. `q`: trimmed, 1 to 100 characters, case-insensitive substring of customer legal name or code. `status`: one of `DRAFT`, `CREDIT_BLOCKED`, `SUBMITTING`, `SENT_TO_ERP`, `SUBMIT_ERROR` (provisional decision 2026-12-03). `customerCode`: exact; a customer the user cannot list returns an empty list. |
| Update     | Not applicable: reads only. `canEdit` is true when the user may edit or submit the order under the existing rules (owner seller within their portfolio, or manager).                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Errors     | 400 for an invalid `status`, `q`, or id; 401 without a valid session; 403 for finance and admin on the listing, and for a seller on an order they did not create of a customer outside their portfolio (detail and history); 404 for an unknown order. An empty listing is `200` with `items: []`. Problem Details for every error.                                                                                                                                                                                                                                                                    |

## Acceptance criteria

- [x] Given a seller, when they list orders, then they get the orders they created and the orders of their portfolio customers created by others, newest first, with customer, date, total, status, ERP number, and creator.
- [x] Given an order the manager created for a customer of Patrícia's portfolio, when Patrícia lists orders or reads the order, then she sees it with the manager as creator and `canEdit` false.
- [x] Given part of a customer's name or code, when the listing is filtered by `q`, then only matching orders return; given a status, then only orders in that status return; given a customer code, then only that customer's orders return.
- [x] Given an invalid status filter, when the listing is requested, then the API answers 400.
- [x] Given a seller with no visible orders, when they list orders, then the API answers 200 with an empty list.
- [x] Given finance or admin, when they list orders, then the API answers 403.
- [x] Given an order, when its history is requested by a user who may read it, then every status change returns oldest first with from, to, user, date and time, and note.
- [x] Given an order of a customer outside the seller's portfolio that the seller did not create, when the seller reads its detail or history, then the API answers 403.
- [x] Given an unknown order, when its detail or history is requested, then the API answers 404; without a session, 401.

## Technical constraints

- Module code stays in `src/modules/orders/` (repository, service, routes, schemas), registered in `src/app/create-app.ts` behind `requireAuth`; modules do not import other modules.
- Zod validates query, params, and responses; the same schemas generate `openapi.json` (`pnpm openapi:check` runs in `verify`).
- Errors use Problem Details; no internal error reaches the client.
- HTTP tests with an injected repository (as in `src/app/orders.test.ts`) and an integration test of the new queries against Postgres.
- No migration: `Order`, `OrderStatusHistory`, `User`, and `Customer` already hold every field.
- No new dependency.

## Context and references

- PRD v1.1: US-009, EP-04, RN-08, RN-12, sections 4.2 and 7.1.
- `openspec/changes/f05-order-draft` (order reads and access), `openspec/changes/f07-order-submission` (status trail).
- `src/modules/orders/order-access.ts`, `src/shared/customer-portfolio.ts`.
- Web counterpart: `PTA-Squad-Matheus-Lins-web`, change `f09-order-tracking`.

## Pending decisions

None. The listing rule for orders created by the manager was decided on
2026-12-02 (option B). The manager listing scope, the accepted status filter,
and the empty result for a foreign `customerCode` were decided by the developer
on 2026-12-03 under the owner's delegation and may be revised in review.
