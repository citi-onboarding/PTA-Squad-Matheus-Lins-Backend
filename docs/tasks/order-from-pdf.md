---
title: "Order PDF becomes a draft checked against the ERP (F19, #18)"
date: 2026-12-07
owners: [thiagoac07]
tags:
  [
    f19,
    us-019,
    rn-01,
    rn-02,
    rn-04,
    rn-05,
    rn-06,
    rn-10,
    rn-19,
    documents,
    orders,
    ai,
  ]
related_specs:
  [
    openspec/changes/f23-agent-foundation/specs/document-triage/spec.md,
    openspec/changes/f18-triage-type-customer/specs/document-triage/spec.md,
    openspec/changes/f05-order-draft/,
  ]
related_adrs: [ADR-0007, ADR-0008, ADR-0014, ADR-0015, ADR-0016]
---

# Order PDF becomes a draft checked against the ERP (F19, #18)

## Objective

The triage (F23, F18) says that a document is an order and whose it is, but the
seller still types every item into a draft by hand. This task turns an order PDF
into a proposal checked against the ERP: each item linked to an active catalog
product, with the PDF excerpt it came from, and the alerts the code computes.
Once the seller confirms it, the proposal becomes a draft order that follows the
Sprint 2 flow. The agent never sends anything to the ERP (US-019).

## Scope

### Included

- An item extraction step in the triage agent for a document classified
  `ORDER`: description, printed code, quantity, unit, printed price, and the
  excerpt (page and text) of each line.
- Linking each item to an active catalog product through the product lookup.
- Metres to rolls in code: flexible cable 100 m, corrugated conduit 50 m, LED
  strip 5 m, always rounded up, with the values in configuration.
- Alerts computed in code: customer not active, total above the available limit
  (RN-01), overdue receivables, inactive product, and printed price different
  from the ERP price.
- Lines of the same product grouped, asking the seller to confirm the sum.
- An item with no matching product, or with a unit that does not fit, is marked
  for review with no presumed quantity.
- `POST /documents/:id/order-draft`: the seller confirms the proposal (with
  corrections) and the portal creates or completes the draft order with
  `source = PDF` and the document linked to the order.
- A migration linking documents and orders (`Order.documentId` in the task; `Document.orderId` and `OrderItem.documentId` after the PM review of 2026-12-08).

### Out of scope / Non-goals

- Sending the order to the ERP (submission of #8, screen of #9).
- The PDF price beside the ERP price item by item (F25, Could): only the alert.
- The triage screen (#20).
- Discounts or negotiated prices: the list price applies (RN-05).
- Contract data extraction (#19) and the "other" document flow (F24).
- Changing the classification or the customer identification of #17.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | Proposal: `customerCode`, `items` [{`productCode` or null, `description`, `quantity` or null, `unit`, `printedPriceCents` or null, `source` {`page`, `text`}, `needsReview`, `reviewReason`}], `alerts` [{`kind`, `message`}], `totalCents` at the ERP price. `Order` gains `documentId` (migration; replaced on 2026-12-08 by `Document.orderId` and `OrderItem.documentId`). |
| Uniqueness | A product appears once in the draft (RN-06); the confirmation sums the grouped lines.                                                                                                                                                                                                                                                                                          |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                                                |
| Update     | When the seller already has a draft for the customer, the confirmation adds the items to it, summing quantities (the #5 rule), and the answer says so.                                                                                                                                                                                                                         |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                |
| Errors     | 422 for an item still marked for review, a quantity that is not an integer above zero, an inactive product, or more than 50 items; 409 when the document is not `ORDER`, has no customer, or was already confirmed; 404 for a document or customer of another seller.                                                                                                          |

## Acceptance criteria

- [ ] Given an order PDF with 8 catalog items, when the triage finishes, then the proposal shows the 8 items linked to their products, with the quantity and the PDF excerpt of each.
- [ ] Given "200 m de cabo flexível", when the triage finishes, then the proposed quantity is 2 rolls and the excerpt shows the original text.
- [ ] Given an item with no matching active product, when the triage finishes, then it is marked for review with no quantity.
- [ ] Given the same product on two lines, when the triage finishes, then the lines appear together and the confirmation asks for the sum.
- [ ] Given a blocked customer with overdue receivables and a total above the limit, when the triage finishes, then the three alerts appear.
- [ ] Given a printed price different from the ERP price, when the triage finishes, then the item has the alert and the total uses the ERP price.
- [ ] Given a confirmed proposal, when the seller confirms, then a DRAFT order exists with `source` PDF, the items, and the document linked, and nothing was sent to the ERP.
- [ ] Given a seller with a draft for the customer, when the seller confirms, then the items are added to that draft with summed quantities and the answer says so.
- [ ] Given an item still marked for review, a quantity that is not a positive integer, an inactive product, or more than 50 items, when the seller confirms, then the answer is 422 and no order changes.
- [ ] Given a document that is not `ORDER`, has no customer, or was already confirmed, when the seller confirms, then the answer is 409.
- [ ] Given a document or customer of another seller, when the seller confirms, then the answer is 404.

## Technical constraints

- Available limit through the shared rule (`src/shared/customer-credit.ts`,
  ADR 0008), with ERP receivables only.
- Create and complete the draft through the existing order service, without
  duplicating the #5 rules.
- A new migration linking documents and orders (see the PM decision of 2026-12-08).
- No Anthropic call outside the adapter (`src/shared/ai/ai-agent.ts`); in tests
  only the Anthropic HTTP is simulated, with recorded answers.
- AI limits (PM, 2026-12-04): Claude Haiku 5.5; `max_tokens` 2,048 for the
  extraction; at most 30,000 input tokens per call; at most 6 calls per
  document; a run stops above an estimated US$ 0.03. The extraction is one call
  whenever the PDF fits; metres, alerts, and prices are code, with no extra
  call. Manual tests with the real key: at most US$ 0.50 in total.
- Test fixtures are own fictional PDFs; the measurement on the client's 18
  documents is task #29.

## Context and references

- PRD: US-019, RN-01, RN-02, RN-04, RN-05, RN-06, RN-10, RN-19.
- Meeting of 2026-12-02: rolls of 100 m (flexible cable), 50 m (corrugated
  conduit), and 5 m (LED strip), always rounded up. The written confirmation is
  on the agenda of 2026-12-07; if it changes, only the configuration changes.
- Depends on the agent base (#16, `f23-agent-foundation`) and the order draft
  (#5, `f05-order-draft`). It does not depend on #17: the tests create the
  document already classified. #17 is merged (`f18-triage-type-customer`,
  ADR 0015: a customer of another portfolio stays on the document with
  `outsidePortfolio`).
- Code: `src/modules/documents/`, `src/modules/orders/orders.service.ts`
  (`OrderDraftService`), `src/modules/orders/order-draft.rules.ts` (`planAdd`).

## Pending decisions

None. Decided by the task owner on 2026-12-07:

- **Who links the items to the catalog:** the portal code runs the product
  lookup after one extraction call and records each lookup as a run step, as
  #17 did for the customer (option b). The model does not call
  `query_products` item by item.
- **Source of a completed draft:** a draft the seller created in the portal
  keeps `source = PORTAL` and gains `documentId`; only a draft created by the
  confirmation starts with `source = PDF` (option a).
- **Already confirmed (409):** an order is linked to the document through
  `Order.documentId` (option a). Replaced by the PM on 2026-12-08: see below.

Decided by the PM on 2026-12-08, in the review of PR #26:

- **A PDF becomes an order once.** The confirmation is recorded on the document
  (`Document.orderId`, `orderConfirmedAt`, `orderConfirmedByUserId`; several
  documents per order) instead of `Order.documentId`, marked atomically with the
  items, and each order line records the document that brought its product
  (`OrderItem.documentId`). A document stays confirmed after its draft is
  removed; to order it again, the seller uploads the PDF again.
- **Roll length:** a flexible cable roll has 100 m, as the meeting of
  2026-12-02 said.
