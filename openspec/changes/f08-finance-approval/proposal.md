## Why

F08 (US-008, RN-03, RN-12). An order blocked by credit (`CREDIT_BLOCKED`) has no
way out today: `OrderStatus` already has `AWAITING_FINANCE`, `APPROVED`, and
`REJECTED`, but no route reaches them. The seller cannot ask finance for an
exception, and finance cannot approve or refuse one. In the 2026-12-02 meeting
DistriLux confirmed that only finance (Sérgio) approves, case by case, with no
maximum amount, and that a blocked order never expires.

## What Changes

- `POST /orders/:id/forward-to-finance` with a justification: the order's
  seller or the manager moves a `CREDIT_BLOCKED` order to `AWAITING_FINANCE`.
- `GET /finance/queue`, finance only: every order awaiting finance with the
  customer, seller, total, current available limit, excess, and justification.
- `POST /orders/:id/finance-approval`, finance only: approves and, in the same
  call, sends the order to the ERP through the existing submission (US-007),
  skipping only the credit-limit rule (RN-03). Active customer (RN-02), active
  product (RN-04), and send-time price (RN-05) are still checked; one ERP order
  at most (RN-07).
- `POST /orders/:id/finance-refusal` with a reason, finance only: the order
  becomes `REJECTED`, which is final.
- A retry of an approved send that failed (`SUBMIT_ERROR`) is not blocked by
  credit again.
- `GET /orders` lists and filters the three new statuses; `GET /orders/:id`
  shows the justification and the refusal reason.
- Additive migration on `Order`: `forwardJustification`, `refusalReason`,
  `financeDecisionByUserId`, `financeDecisionAt`.

Out of scope: the screens (#35); expiring a blocked order (it never expires);
a maximum approval amount or more than one approver (none exist); seller
cancellation (no Cancelled status in RN-12; PM decision); e-mail or push
notifications.

## Capabilities

### New Capabilities

- `finance-approval`: forwarding a credit-blocked order to finance, the finance
  queue, approval with the ERP send, refusal, and the retry of an approved send.

### Modified Capabilities

- `order-tracking`: the listing filter accepts `AWAITING_FINANCE`, `APPROVED`,
  and `REJECTED` (introduced by `f09-order-tracking`; archive after it).

## Impact

- Business: blocked orders reach the ERP when finance approves (US-008).
- Security: finance-only approval and refusal enforced by the API (RN-08);
  justifications and reasons are stored, never logged.
- API contract: four new routes; `OrderDetail` gains `forwardJustification`
  and `refusalReason`; the listing's `status` enum grows. `openapi.json` is
  regenerated.
- Data: one additive migration; no applied migration changes.
- Observability: no new logs; status changes stay in `OrderStatusHistory`.
- Documentation: `docs/changes/f08-finance-approval.md`, ADR 0020, and the
  regenerated `openapi.json`.
- Code: `src/modules/orders` (submission service and repository, tracking),
  `src/app` wiring. ADR 0020 records how the approved send skips only the
  credit rule.
