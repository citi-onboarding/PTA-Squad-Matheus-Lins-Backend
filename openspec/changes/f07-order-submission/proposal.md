## Why

F05 creates and edits orders and F06 checks their credit, but users still need
a way to send an eligible order to the ERP. F07 (US-007) delivers submission
without re-entry or duplicate ERP orders, with price review and a status trail
(RN-05, RN-07, RN-12).

## What Changes

- Add a backend submission endpoint for a seller acting on their own order
  within their current portfolio or a manager acting on any eligible order
  (RN-08).
- Read current ERP product prices, require confirmation when prices change,
  and reuse the fresh credit guard (RN-01 through RN-06).
- Send the ERP a stable submission key and request body across retries. Record
  accepted ERP prices, totals, the ERP number, and status transitions.
- Report definitive refusals in Portuguese and preserve recovery information
  when acceptance is uncertain.
- Scope is limited to the backend. Finance approval, order listing, UI changes,
  and creation of test orders in the real ERP are outside this change.

## Capabilities

### New Capabilities

- `order-submission` covers price review, credit gating, ERP creation, recovery,
  and the order's submission status trail.

### Modified Capabilities

None.

## Impact

- **API** adds `POST /orders/:id/submit`, Zod contracts, and generated OpenAPI.
  ERP calls add `GET /v1/produtos/{codigo}` and `POST /v1/pedidos`.
- **Database** reuses the unique keys and status history from ADR 0007. An
  additive migration is proposed for persistent submission data if needed.
- **Security** reuses session authentication, role, ownership, and portfolio
  rules. The ERP key stays in the backend (RN-14).
- **Operations** must be able to distinguish pending acceptance from a
  definitive refusal. Status and safe failure codes are sufficient for the
  portal response and diagnostic logs.
- **Documentation** includes the task, generated contract, change summary,
  and a proposed ADR on idempotency. The observed same-key replay rule is
  established by the 2026-12-01 ERP experiment. The design lists the remaining
  recovery and confirmation decisions for implementation review.
