## Why

The triage (F23, F18) tells a seller that a PDF is an order and whose it is, but
the seller still types every item into a draft by hand, which is the slow and
error-prone step US-019 exists to remove. This change turns an order PDF into a
proposal checked against the ERP and, once the seller confirms it, into a draft
order that follows the Sprint 2 flow (task #18, F19, US-019).

## What Changes

- The triage of a document classified `ORDER` extracts its lines in one model
  call: description, printed code, quantity, unit, printed price, and the
  excerpt (page and text) of each line.
- The portal links each line to the catalog with the product lookup (RN-10):
  the model never chooses the product. Each lookup is recorded as a run step.
- Metres become rolls in code (flexible cable 100 m, corrugated conduit 50 m,
  LED strip 5 m, always rounded up), from configuration.
- `GET /documents/:id` gains `proposal` for an order document: the items, each
  with `needsReview` and `reviewReason`, the alerts the code computes (customer
  not active, total above the available limit, overdue receivables, inactive
  product, printed price different from the ERP price, the same product on
  several lines), and the total at the ERP list price (RN-01, RN-04, RN-05).
- New `POST /documents/:id/order-draft`: the seller confirms the proposal with
  corrections and the portal creates a draft with `source = PDF`, or completes
  the seller's existing draft for that customer by summing quantities (RN-06,
  the #5 rule). The document records the order it went into and becomes an
  order only once; each line records the document that brought its product.
  Nothing is sent to the ERP.
- Migration: `Document.orderId`, `orderConfirmedAt`, `orderConfirmedByUserId`,
  and `OrderItem.documentId`, optional (PM, 2026-12-08, replacing
  `Order.documentId`).

Non-goals: sending to the ERP (#8, #9); the PDF price beside the ERP price per
item (F25); the triage screen (#20); discounts or negotiated prices (RN-05);
contract extraction (#19); the "other" document flow (F24); any change to the
classification or customer identification of #17.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-triage`: adds the order extraction, the proposal on the document
  detail, and the confirmation into a draft order. The capability is introduced
  by the unarchived `f23-agent-foundation` and extended by
  `f18-triage-type-customer`; this delta only adds requirements.

## Impact

- **API:** additive. `GET /documents/:id` gains `proposal` (null unless the
  document is an order with a finished extraction). New
  `POST /documents/:id/order-draft` (200, 400, 401, 403, 404, 409, 422).
  `openapi.json` regenerated.
- **Database:** one migration adding the nullable `Document.orderId`,
  `orderConfirmedAt`, `orderConfirmedByUserId`, and `OrderItem.documentId`.
  Existing rows keep them null; rolling back drops the columns.
- **Modules:** the documents module defines the port it needs to create or
  complete a draft; `src/app` wires it to the orders module's existing draft
  service, which gains one method that adds several items in one transaction
  with the #5 rules. No module imports another.
- **Security:** the confirmation follows RN-08: a seller confirms only their own
  documents and customers of their portfolio (404 otherwise, ADR 0015 keeps the
  identification of another portfolio read-only). The proposal shows no credit
  data of a customer outside the reader's portfolio.
- **AI cost:** one extra model call per order document (`max_tokens` 2,048,
  within the F23 limits of 6 calls and US$ 0.03 per run). Tests use recorded
  answers only.
- **Observability:** each product lookup is a run step; the order history keeps
  its DRAFT entry.
- **Documentation:** `docs/tasks/order-from-pdf.md`,
  `docs/changes/f19-order-from-pdf.md`, the ADR evaluation.
