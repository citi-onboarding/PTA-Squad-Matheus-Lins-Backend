---
title: Block orders above the limit or for customers who are not active
date: 2026-12-01
owners: [Flávio Norberto Marques de Santana]
tags: [F06, US-006, RN-01, RN-02, RN-03, RN-12, orders, credit, erp]
related_specs:
  - openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md
  - openspec/changes/f06-credit-guard/specs/erp-data-synchronization/spec.md
  - openspec/changes/erp-sync-persist/specs/erp-data-synchronization/spec.md
  - openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md
  - openspec/changes/f05-order-model/specs/order-records/spec.md
related_adrs: [ADR-0001, ADR-0003, ADR-0004, ADR-0007, ADR-0008]
---

# Block orders above the limit or for customers who are not active

## Objective

No order leaves above the customer's available limit or for a customer who is
not active. At submission, the portal re-reads the customer's status and
receivables from the ERP and decides whether the order may leave, because the
stored data can be up to one hour old (US-002). F06 (US-006), sprint 2,
3 story points.

## Scope

### Included

- `refreshCustomerFromErp(code)`: `GET /v1/clientes/{codigo}` and
  `GET /v1/titulos?cliente=`, stored in the database, returning the
  recalculated available limit. It reuses `getCustomer` (already in the ERP
  client, PR #8) and the erp-sync mappers and writes.
- A credit guard that decides with that fresh data.
- `checkOrderCredit(orderId, userId)`, returning
  `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`,
  called by the submission flow. No route of its own: in the prototype the
  screen has no review step.
- The CREDIT_BLOCKED status in the order history when the total is above the
  limit.

### Out of scope / Non-goals

- Sending the order to the ERP.
- Finance approval and releasing a CREDIT_BLOCKED order (US-008).
- Expiry of a blocked order (open question with Fernanda, PRD 12.4).
- The Refresh button of the customer record.
- Any HTTP route or OpenAPI change.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Result: `allowed` (boolean); `reason` (`CUSTOMER_NOT_ACTIVE`, `CREDIT_LIMIT_EXCEEDED`, `ERP_UNAVAILABLE`, or `null` when allowed); `availableLimitCents` (integer, may be negative; `null` when the ERP could not confirm it); `totalCents`; `excessCents` (`max(0, total − available)`); `customerStatus` (`null` when unconfirmed).                                                                                                                                                                 |
| Uniqueness | A credit block records one DRAFT → CREDIT_BLOCKED history entry per order, even when two checks run at the same time.                                                                                                                                                                                                                                                                                                                                                                                 |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Update     | Allowed: customer ACTIVE in the ERP and total ≤ the limit recalculated with the current receivables (RN-01, RN-02, RN-03); the order stays DRAFT. By status: customer BLOCKED or INACTIVE, or missing in the ERP → `CUSTOMER_NOT_ACTIVE`; the order stays DRAFT. By credit: total > limit → `CREDIT_LIMIT_EXCEEDED`; the order becomes CREDIT_BLOCKED with date, time, and user (RN-12). The refresh stores the customer and its receivables, and never replaces stored ERP data with older ERP data. |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Errors     | Blocks are returned with `allowed=false`, never thrown; the caller decides the HTTP answer. ERP down after the client's retries, ERP daily limit, invalid ERP data, or a receivable of another customer → `ERP_UNAVAILABLE`; never released with old data. An unknown order rejects with `OrderNotFoundError`, and an order that is not DRAFT with `OrderNotDraftError`, both before the ERP is called.                                                                                               |

## Acceptance criteria

- [x] Given total ≤ limit and an ACTIVE customer, when checked, then `allowed=true`.
- [x] Given total > limit, when checked, then `allowed=false` with limit, total, and excess, and the order becomes CREDIT_BLOCKED in the history.
- [x] Given a customer that became BLOCKED in the ERP after the draft, when checked, then `allowed=false` with `CUSTOMER_NOT_ACTIVE` and the customer status is updated in the database.
- [x] Given a new receivable in the ERP since the last sync, when checked, then the limit counts that receivable.
- [x] Given the ERP answering 503 to every attempt, when checked, then `allowed=false` with `ERP_UNAVAILABLE`.
- [x] Given an order that is not DRAFT (for example CREDIT_BLOCKED or AWAITING_FINANCE), when checked, then the check rejects with `OrderNotDraftError` without calling the ERP or changing the order. Added in the PR #12 review.
- [x] Given the ERP answering the customer filter with a receivable of another customer, when checked, then `allowed=false` with `ERP_UNAVAILABLE` and nothing is stored. Added in the PR #12 review.
- [x] Given a customer or receivable stored with a newer ERP update time than the ERP answer, when checked or synchronized, then the stored data is kept and used. Added in the PR #12 review.

## Technical constraints

- Calls to the ERP only through `src/shared/erp`; `getCustomer(code)` already
  exists; `listReceivables` gains the per-customer filter (`?cliente=` on
  `GET /v1/titulos`).
- Reuse the available-limit rule (`src/shared/customer-credit.ts`, ADR 0008);
  mock only the ERP HTTP.
- Tests of the function, with no route, creating the order directly in the
  database (they do not depend on the draft routes).
- Modules must not import other modules: the orders module reaches the
  erp-sync refresh through a shared contract and the app composition.
- No migration: the F05 model already has CREDIT_BLOCKED and the status history.

## Context and references

- PRD: US-006, RN-01, RN-02, RN-03, RN-12; ERP Swagger (`/v1/clientes/{codigo}`, `/v1/titulos`).
- Depends on: "Calculate available credit and expose customer search and
  detail" (F04, `docs/tasks/customer-credit-api.md`); "Model the order and
  search active products" (F05, `docs/tasks/order-model.md`); ERP HTTP client
  (sprint 1, `docs/changes/erp-client.md`).
- Unblocks: "Send the order to the ERP without duplicating it and check the
  price"; "Refresh the customer now".
- Handoff to the submission task: the check uses the stored `Order.totalCents`;
  if the submission recalculates prices from the ERP table (RN-05), it must run
  the check again with the new total.
- OpenSpec change: `openspec/changes/f06-credit-guard/`.

## Pending decisions

None. Decided by the project manager on 2026-12-01, during the PR #12 review:

- `checkOrderCredit` takes `userId` in addition to `orderId`, because RN-12
  requires the user in the status history.
- An order that is not DRAFT is a caller error (`OrderNotDraftError`), like an
  unknown order; the check never returns a decision for it.
- A receivable of another customer in the ERP answer makes the check
  `ERP_UNAVAILABLE`.
- Stored ERP data is never replaced by older ERP data, in the sync and in the
  refresh.
