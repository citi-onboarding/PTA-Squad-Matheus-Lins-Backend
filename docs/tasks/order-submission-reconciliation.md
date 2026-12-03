---
title: Reconcile uncertain ERP submissions by portal reference
date: 2026-12-03
owners: []
tags: [F07, US-007, RN-07, RN-12, RN-15, follow-up]
related_specs:
  - openspec/changes/f07-order-submission/specs/order-submission/spec.md
related_adrs: [ADR-0011]
---

# Reconcile uncertain ERP submissions by portal reference

> Status: draft for triage. Recorded during the F07 review so the team can
> decide whether it becomes a later task. Nothing here is implemented.

## Objective

F07 never sends a second ERP order for one portal order, but three rare paths
leave an order stuck with no way out through the portal. The usual workaround
is to create the order again. That workaround is safe only when the original
never reached the ERP, which the seller cannot know. If it did reach the ERP,
the new portal order carries a new key and the ERP creates a second order for
the same sale: goods invoiced twice, receivables duplicated, and the
customer's credit consumed twice (the intent of RN-07, RN-01 and RN-03).

The goal is to let the API settle an uncertain submission itself by finding
the order in the ERP through its `referenciaPortal`.

### Stuck paths found in the F07 review

| Case | When it happens                                                                                                                                      | Current behavior                                                                                                     | Is "create it again" safe?                                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A    | The first attempt times out or receives 503, and a later attempt (automatic or Try again) receives 422, for example after a product became inactive. | The order stays in `SUBMIT_ERROR` with the original key. Each retry receives 422 again. It cannot be edited or sent. | Almost always. Unsafe only if the ERP validates the body before it checks the key and the first attempt was accepted. |
| B    | The ERP definitively refuses the first attempt while the same seller already has another editable draft for the same customer.                       | The refused order stays in `SUBMIT_ERROR` marked as refused, to keep one draft per seller and customer (F05).        | Yes. The ERP refused the first attempt, so it holds no order.                                                         |
| C    | The process stops, or PostgreSQL fails, between committing `SUBMITTING` and recording the outcome.                                                   | The order stays in `SUBMITTING` forever. The task forbids a new create call in this status.                          | Only if the ERP never received the request.                                                                           |

No business rule is violated by the code itself. The risk comes from the manual
workaround in cases A and C.

### Interim manual procedure

Before creating a stuck order again (cases A and C), check `GET /v1/pedidos`
for an order whose `referenciaPortal` equals the portal order ID and whose
customer and items match. If it exists, do not create it again; record its
number. If it does not exist, the order can be created again.

## Scope

### Included

- ERP adapter: find an order by `referenciaPortal` by walking
  `GET /v1/pedidos` (50 per page), validating every order with Zod.
- Case A: on a 422 after a possibly accepted attempt, look the order up.
  Found with the same customer, items and quantities: record the ERP number,
  receipt prices and `SENT_TO_ERP`. Not found: treat the refusal as definitive,
  return to `DRAFT` and clear the key (the original F07 rule). Lookup failure:
  keep `SUBMIT_ERROR`.
- Case C: when a submit finds `SUBMITTING` older than the longest possible
  send, look the order up. Found: record it as above. Not found: move to
  `SUBMIT_ERROR` and replay the original key and body. Younger than that
  limit: keep answering 409.
- Status history with the acting user for every reconciliation transition.

### Out of scope / Non-goals

- Case B. It is safe to create again; how to reopen the refused order next to
  another draft is an F05 coordination decision.
- Tracking ERP order status after a successful submission (US-009, US-010).
- Background jobs or timers. Reconciliation runs only on a user's submit.
- Deleting or cancelling ERP orders (the ERP does not allow it).

## Rules and contract

| Item       | Definition                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | No new request fields. `referenciaPortal` stays the portal order ID as a string.                                                                                                            |
| Uniqueness | A match requires the same `referenciaPortal`, customer, products and quantities, because local and production databases can share the team's ERP key and reuse the same order IDs.          |
| Listing    | `GET /v1/pedidos` has no `referenciaPortal` filter. Walk every page until a match or the last page. The team had one page on 2026-12-01.                                                    |
| Update     | A found order records `erpOrderNumber`, receipt prices and `SENT_TO_ERP`. A confirmed absence in case A clears the key and returns to `DRAFT`. A confirmed absence in case C keeps the key. |
| Deletion   | Not applicable.                                                                                                                                                                             |
| Errors     | Lookup failure keeps the current state and answers 502 `SUBMIT_ERROR`. A recent `SUBMITTING` still answers 409.                                                                             |

## Acceptance criteria

- [ ] Given an order whose retry received 422, when the ERP lists an order with its reference, customer and items, then the portal records that number and `SENT_TO_ERP`.
- [ ] Given an order whose retry received 422, when the ERP lists no such order, then the portal returns the Portuguese refusal, restores `DRAFT` and clears the key.
- [ ] Given an order in `SUBMITTING` older than the send limit, when the ERP lists it, then the portal records it without a create call.
- [ ] Given an order in `SUBMITTING` older than the send limit, when the ERP does not list it, then the portal replays the original key and body once.
- [ ] Given an order in `SUBMITTING` younger than the send limit, when it is submitted, then the response is 409 and no ERP call occurs.
- [ ] Given a listed order with the same reference but other items, when reconciling, then it is not treated as a match.

## Technical constraints

- Only through `src/shared/erp`; mock only the ERP HTTP boundary.
- Keep HTTP calls outside database transactions and reuse the F07 row lock.
- Respect ERP limits (RN-15): the lookup runs only on these error paths.

## Context and references

- ERP Swagger 3.3.0: `GET /v1/pedidos` "Lista os pedidos do seu time" (team
  scoped), pages of up to 50, each order with `referenciaPortal`, customer and
  items. No filter by reference.
- Team ERP experiment on 2026-12-01 (order 70002, customer C0001, product
  P00001, reference `teste-idem-2026-12-01`): the same key and body returned
  201 with the original order; the same key with another body returned 409;
  the listing showed the order once with its reference. Test order 70002 stays
  in the team's listing because the ERP does not delete orders.
- [F07 task](order-submission.md), [ADR 0011](../adr/0011-persist-erp-submission-identity.md).

## Pending decisions

- [ ] Whether this becomes a task, and in which sprint.
- [ ] Send limit for case C. The derived value is 20 minutes: the current
      retry policy allows 4 attempts of 60 seconds plus up to 3 waits of
      300 seconds requested by `Retry-After` (about 19 minutes).
- [ ] Confirm with the ERP owner whether the key is checked before the body is
      validated. If so, case A can return to `DRAFT` without the lookup.
