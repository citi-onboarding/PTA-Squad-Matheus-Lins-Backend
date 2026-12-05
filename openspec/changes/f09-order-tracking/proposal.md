## Why

A seller must answer a customer about an order without calling anyone (F09,
US-009, EP-04). The API can create, edit, and submit orders, but it cannot list
them or show their status history, and a seller cannot read an order of their
own portfolio that the manager created (PRD 4.2 lets the manager order for any
customer). The portal's "Meus pedidos" screen, due in week 3, needs these reads.

## What Changes

- Add an order listing for sellers and managers, newest first, with customer,
  creation date, total, status, ERP number, source, and creator, filtered by a
  customer name or code fragment, a status, or a customer code.
- A seller lists and reads the orders they created plus the orders of customers
  in their own portfolio created by someone else (decided 2026-12-02, option B,
  RN-08). A manager lists the orders she created; finance and admin cannot list.
- Widen the order detail with customer name, source, ERP number, creation date,
  creator, and whether the user may edit or submit the order. Existing fields
  are unchanged.
- Add the order status history read: from, to, user, date and time, and note
  (RN-12).
- Editing and submission rules stay as they are: seeing an order is not editing it.

Out of scope: a listing of every order for managers or finance (US-010),
pagination, portal screens (web change `f09-order-tracking`), sending from the
listing, and legacy spreadsheet orders (backend PR #17).

## Capabilities

### New Capabilities

- `order-tracking`: listing a user's visible orders, reading an order's detail
  by portfolio, and reading its status history.

### Modified Capabilities

None. The order read rule of F05 lives in the active change `f05-order-draft`,
not yet in `openspec/specs/`; the widened read is specified here, in
`order-tracking`, and the design records how the two meet.

## Impact

- **API**: adds `GET /orders` and `GET /orders/{id}/history`; adds fields to
  the `GET /orders/{id}` response (additive, non-breaking). Zod contracts and
  the generated `openapi.json` change together.
- **Database**: read-only queries on existing tables; no migration.
- **Security**: the API enforces the listing and read rules (RN-08); a seller
  never receives an order outside their creations and portfolio. No personal
  data is logged.
- **Business**: the seller answers order questions alone; CREDIT_BLOCKED orders
  stay visible until acted on (no expiry, confirmed 2026-12-02).
- **Observability**: no new logs or metrics; existing request logs apply.
- **Documentation**: task `docs/tasks/order-tracking.md`, change summary, and
  ADR evaluation at consolidation.
