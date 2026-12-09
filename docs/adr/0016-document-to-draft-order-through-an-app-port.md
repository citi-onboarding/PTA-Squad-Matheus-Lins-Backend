---
title: ADR-0016
status: proposed
date: 2026-12-07
owners: [thiagoac07]
tags: [f19, us-019, rn-05, rn-06, rn-10, documents, orders, architecture]
supersedes: null
superseded_by: null
---

# 0016: An order document becomes a draft order through a port that the app wires to the order rules

## Context

Task #18 (F19, US-019) turns the proposal of an order PDF into a draft order.
The proposal lives in the documents module; the draft rules (list price, one
line per product with summed quantities, at most 50 items, quantities from 1 to
9999, customer status and portfolio) live in the orders module (F05, ADR 0007).
The architecture forbids a module from importing another
(`tests/architecture`, `openspec/config.yaml`): dependencies flow from
`src/app` to `src/modules` to `src/shared`. This is the first time one module
needs another module's behavior, and the triage tasks that follow (#19
contracts, #20 the screen) will meet the same need.

The confirmation also has to be atomic: creating the draft and adding items in
separate transactions would leave an empty or half-filled draft when an item
breaks a rule. And the order must remember which document it came from, both to
answer "already confirmed" (409) and to trace the order back to the PDF. Two
PDFs of one customer can complete the same draft, so one order can come from
several documents.

## Decision

- **A port owned by the consumer.** The documents module declares the interface
  it needs (`OrderDrafting.draftFromDocument`) in its own files. It never imports
  the orders module.
- **Served in `src/app`.** `src/app/document-order-drafting.ts` implements the
  port with the orders module's `OrderDraftService` and maps the order rules'
  errors to the statuses of the document route. `create-app.ts` injects it.
- **The rules stay in their module.** `OrderDraftService.draftFromDocument`
  reuses `planAdd` and the F05 checks; `OrderRepository.draftForDocument` finds
  or creates the user's draft and runs the edit in one transaction, so a broken
  rule rolls everything back.
- **The document records its confirmation** (PM, 2026-12-08, replacing
  `Order.documentId`). `Document.orderId` (nullable, indexed, `ON DELETE SET
NULL`), `orderConfirmedAt`, and `orderConfirmedByUserId` say which order a
  document went into, who confirmed it, and when; several documents can point
  to one order. `OrderItem.documentId` records the document that brought each
  product; a line that already existed keeps its origin. A new draft from a
  document starts with `source = PDF`; a completed draft keeps its source.
- **A document becomes an order once.** `OrderRepository.draftForDocument`
  starts its transaction with `UPDATE "Document" ... WHERE "orderConfirmedAt" IS
NULL`; no row updated means 409 and nothing changes. The row lock makes a
  simultaneous second confirmation wait and then find the document confirmed.
  A document stays confirmed after its draft is removed: to order it again the
  seller uploads the PDF again.

Future modules that need another module's behavior follow the same shape: the
consumer declares a port, `src/app` serves it, and the rules are not copied.

## Consequences

### Positive

- The draft rules exist once; a change to F05 applies to drafts from PDFs.
- The module boundary test keeps passing without exceptions.
- A failed confirmation leaves no partial draft.
- The PDF behind an order can be found from the order.

### Negative

- One more indirection: the port, its adapter in `src/app`, and an error
  mapping that must follow new order error codes.
- The orders repository writes the document's confirmation columns inside its
  transaction: the only place the orders module touches the `Document` table,
  needed for atomicity.
- A document whose draft was removed cannot be confirmed again; the seller
  uploads the PDF again (accepted by the PM on 2026-12-08).

## Alternatives considered

### The documents module imports the orders service

The shortest code, but it breaks the dependency rule that the architecture tests
enforce, and couples the two modules in both directions over time.

### Duplicate the draft rules in the documents module

No cross-module dependency, but two copies of RN-05 and RN-06 that would drift,
which the task forbids ("without duplicating the #5 rules").

### Call the existing HTTP routes (`POST /orders`, `POST /orders/:id/items`)

Reuses the public contract, but one request per item cannot be atomic, and the
API would call itself.

### `Order.documentId`, as the task first named it

One document per order: a draft completed by a second PDF lost the first link,
so the first PDF could be confirmed again and double its quantities, and two
simultaneous confirmations could both pass the check. Replaced on 2026-12-08.

### A link table between documents and orders

Allows many documents per order, but a document goes into one order only, so a
column on the document is enough.

## References

- OpenSpec change: `openspec/changes/f19-order-from-pdf/` (design D5 and D6)
- Change summary: `docs/changes/f19-order-from-pdf.md`
- Task: `docs/tasks/order-from-pdf.md`
- ADR 0007 (order data model), ADR 0014 (triage agent), ADR 0015 (customer
  outside the portfolio)
- PRD: US-019, RN-05, RN-06, RN-10
