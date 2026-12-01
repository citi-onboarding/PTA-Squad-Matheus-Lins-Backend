## Why

The seller builds the order with ERP products and prices, saved as a draft, with no typed price and no repeated item, and always sees the total against the available limit (F05, US-005, RN-02, RN-04, RN-05, RN-06, RN-08, RN-12). The order model exists (F05 order model) but there is no way to create a draft or change its items, which blocks the new-order screen, the ERP submission, and "My orders".

## What Changes

- `POST /orders {customerCode}` creates a DRAFT order for an ACTIVE customer the user may sell to, with a status history entry. When the same user already has a DRAFT for that customer, it answers 200 with that draft instead of creating another (as in the prototype).
- `POST /orders/:id/items {productCode, quantity}` adds an item; a product already in the order adds the quantity to its line.
- `PATCH /orders/:id/items/:productCode {quantity}` sets the quantity; `DELETE /orders/:id/items/:productCode` removes the line.
- `GET /orders/:id` returns the items with subtotals, the total, the available limit, the excess, and `updatedAt` (the auto-save time).
- Rules:
  - quantity is an integer from 1 to 9999, and a line's resulting quantity cannot exceed 9999;
  - `unitPriceCents` is copied from the product's list price on every add or change (RN-05), and subtotal = quantity × unit price;
  - at most 50 distinct items (RN-06); only active products (RN-04); only ACTIVE customers (RN-02);
  - only DRAFT or CREDIT_BLOCKED orders are editable, and editing a CREDIT_BLOCKED order returns it to DRAFT with a history entry (complements RN-12);
  - total, available limit (shared F04 rule), and excess are recalculated on every change.
- Access (PRD 4.2, RN-08): sellers create and change only their own orders, for customers in their portfolio; managers create for any customer and read or change any order; finance reads any order; admins have no order access.

### Out of scope

- ERP check and credit blocking at submission (F06), submission, order listing, discounts, manual prices (RN-05), and order deletion.

## Capabilities

### New Capabilities

- `order-draft`: creating and editing order drafts with ERP prices, the item and status rules, and the total compared to the available limit.

### Modified Capabilities

None.

## Impact

- **Business:** sellers and managers can build orders; unblocks the new-order screen, the ERP submission, and "My orders".
- **API:** five new authenticated routes under `/orders`, documented in the regenerated `openapi.json`. Existing routes are unchanged.
- **Database:** no migration; uses `Order`, `OrderItem` (unique per order and product), and `OrderStatusHistory` from the F05 order model. Item rows are deleted physically.
- **Security:** role and portfolio checks on every route; prices never come from the client.
- **Observability:** request logs keep the existing fields; no order data is logged.
- **Documentation:** `docs/changes/f05-order-draft.md`; ADR evaluated during consolidation.
