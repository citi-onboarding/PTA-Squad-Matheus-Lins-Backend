## Why

F08 / RN-12, DistriLux request of 2026-12-02: a credit-blocked order does not
expire, and "the seller cancels it whenever they want". RN-12 has no Cancelled
status, so today the seller can only reopen the order and leave it idle as a
draft. The PM decided on 2026-12-08 to add the Cancelled status.

## What Changes

- New `CANCELLED` value in `OrderStatus` (additive migration).
- `POST /orders/:id/cancel` with an optional reason (at most 500 characters):
  `DRAFT` or `CREDIT_BLOCKED` → `CANCELLED`, by the order's seller or the
  manager; `CANCELLED` is final.
- A cancelled order is no longer the customer's draft: a new order for the same
  customer opens an empty draft, and the PDF confirmation (#18) does not use it.
- `CANCELLED` is a tracked status: listed and filterable; who, when, and the
  reason are in the order history (RN-12).

Out of scope: cancelling an order awaiting finance, submitting, sent to the ERP,
or with a send error; cancelling in the ERP; automatic cancellation; reopening a
cancelled order; the screens (paired web change).

## Capabilities

### New Capabilities

- `order-cancellation`: the seller or manager cancels a draft or credit-blocked
  order, which becomes final and leaves the order builder.

### Modified Capabilities

- `order-tracking`: the listing filter accepts `CANCELLED` (requirement from
  `f09-order-tracking` as modified by `f08-finance-approval`; archive after
  both).

## Impact

- Business: the seller closes an order that will not be sent, as DistriLux
  asked, and the history keeps who and why (RN-12).
- Security: the API enforces who may cancel (RN-08); finance and admin get 403.
- API: one new route; the `status` enums grow by `CANCELLED`; `openapi.json` is
  regenerated.
- Data: one additive migration (`ALTER TYPE ... ADD VALUE`); no applied
  migration changes.
- Observability: no new logs; the change is in `OrderStatusHistory`.
- Documentation: `docs/changes/order-cancellation.md`; RN-12 gains the
  Cancelled status.
