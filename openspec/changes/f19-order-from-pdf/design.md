## Context

See `proposal.md` for the motivation. The triage run (`DocumentService.run`)
makes one classification call (`max_tokens` 1,024) and stores its answer in
`AgentRun.result`; F18 added the type, the customer identified by the portal,
and the options. The order draft rules live in the orders module
(`OrderDraftService`, `planAdd`, ADR 0007), the credit rule in
`src/shared/customer-credit.ts` (ADR 0008), and the portfolio rule in
`src/shared/customer-portfolio.ts`. Modules do not import other modules;
`src/app/create-app.ts` composes them. Decisions of the task owner (2026-12-07)
are recorded in `docs/tasks/order-from-pdf.md`.

## Goals / Non-Goals

**Goals:**

- One extra model call per order document, everything else in code.
- The draft created or completed only through the F05 rules, in one transaction.
- A proposal that reflects the ERP at the time it is read.

**Non-Goals:**

- Fuzzy product matching beyond code and description lookups.
- Changing the classification prompt or the F18 identification.

## Decisions

### D1. A second agent run for the extraction

After a `DONE` classification with type `ORDER`, the same run job calls the
agent again with the PDF, an extraction instruction, an extraction answer schema,
no tools, and `AI_MAX_TOKENS.extraction` (2,048). Both calls belong to the same
`AgentRun`: tokens and cost are added, and the extraction runs with the limits
the classification left (`limits` on the adapter request: 6 requests minus
those already sent, US$ 0.03 minus the cost so far), so the PM's per-document
limits hold for the pair. The adapter reports the requests it sent and sends
no tool list when a run has none. The extraction's own READ step is dropped:
the steps show the PDF read once. An extraction failure ends the run
`FAILED`, as any other AI failure (F23 D6).

Alternative rejected: extending the classification answer with the lines. It
would raise the classification `max_tokens` above the PM's 1,024 and pay for
extraction on contracts and other documents.

Alternative rejected: the model linking products with `query_products` (task
owner, option b): several model calls per order and a model choosing products
against RN-10.

### D2. Linking in code, recorded as steps

`order-lines.ts` links each line with the pure rules of `order-proposal.ts`: a
printed code that equals a catalog code wins; otherwise the line is linked only
when exactly one active product has every significant word of its
description, compared without case or accents, else it needs review. The
catalog is read once per run from the synchronized `Product` table. Each lookup
is recorded as a `TOOL_CALL` step named `product_lookup_code` or
`product_lookup_description`, as F18 did for the customer.

Alternative rejected: the agent tool's `queryProducts` (a `contains` query).
PostgreSQL compares accents, so "cabo flexível" in a PDF does not find
"Cabo flexivel" in the catalog, and a whole description rarely appears inside
another. The catalog is small (60 products in the local sync); a larger one
would call for a database search.

### D3. Roll lengths in configuration

`src/modules/documents/roll-lengths.ts` holds the configured lengths keyed by
the normalized description prefix (`cabo flexivel` 100, `eletroduto corrugado`
50, `fita de led` 5). Units are normalized (`m`, `mt`, `metro(s)` → metres;
`rl`, `rolo(s)` → rolls; `un`, `unid`, `pc`, `pç` → units). A line in metres for
a product whose ERP unit is a roll converts with `Math.ceil`; a line already in
the product's unit keeps its quantity; anything else needs review. The PM's
written confirmation (agenda of 2026-12-07) changes only this file. On such a
line the printed price is per metre, so `PRICE_DIFFERS` compares it times the
roll length with the ERP price of the roll.

### D4. Store the lines, compute the proposal on read

The run result stores the extracted lines and their links (product code or null,
proposed quantity or null, review reason). `viewOf` builds the proposal when the
document is read: current list prices, product status, customer status,
receivables, and the available limit through `calculateCustomerCredit`. The
alerts and the total therefore follow the ERP, and a customer chosen later
through `PATCH /documents/:id/customer` gets its alerts without a new run.
Customer and credit alerts are omitted for a reader outside the customer's
portfolio (ADR 0015).

### D5. A port for the draft, wired in `src/app`

The documents module declares `OrderDrafting` (`draftFromDocument`). `src/app`
implements it with the orders module: `OrderDraftService.draftFromDocument`
checks role, portfolio, customer status, and products, then the repository, in
one transaction, marks the document confirmed (D6), finds or creates the user's
editable draft for the customer (`source = PDF` only on a new draft), points
the document to it, and applies `planAdd` for each product; a line it creates
records the document in `OrderItem.documentId`. A rule broken midway rolls back
everything, so no empty draft and no confirmation are left behind.

Alternative rejected: calling `createDraft` and then `addItem` per product. Two
transactions per item, and a failure in item 5 leaves a half-filled draft.

### D6. "Already confirmed" is recorded on the document

Decided by the PM on 2026-12-08, replacing `Order.documentId` (option a of the
task owner), which kept one document per order: a draft completed by a second
PDF lost the first link, and the first PDF could be confirmed again, doubling
its quantities.

`Document.orderId` (nullable, `ON DELETE SET NULL`), `orderConfirmedAt`, and
`orderConfirmedByUserId` record the confirmation; several documents can point to
one order, and the detail shows the three fields. The existing `confirmedAt` and
`confirmedBy` stay F18's customer choice. The 409 looks only at
`orderConfirmedAt`: the service checks it first, and the repository's
transaction starts with `UPDATE "Document" ... WHERE "orderConfirmedAt" IS
NULL`; no row updated means 409 with nothing changed, and the row lock makes a
simultaneous confirmation wait and then answer 409. A document stays confirmed
after its draft is removed; to order it again, the seller uploads the PDF again.

### D7. Order of checks on the confirmation

401, 403 (role), 404 (unknown document, another seller's document, or a
customer outside the seller's portfolio), 409 (not `ORDER`, no customer, an
order already linked), 400 (body shape), then 422 (an item still marked for
review in the proposal, quantity, inactive product, more than 50 products after
summing). Body validation runs before the document is read for the 400.

## Risks / Trade-offs

- [The ERP unit of roll products is not confirmed in this repository] → checked
  against the local catalog during Red; the conversion reads the ERP unit, so a
  different code only changes the unit normalization.
- [A document whose draft was removed cannot be confirmed again] → the seller
  uploads the PDF again (PM, 2026-12-08).
- [The whole catalog is read per run and per proposal] → fine for the current
  catalog; a database search replaces it if the catalog grows.
- [Description lookups can match several products] → the line needs review
  instead of guessing; the seller chooses the product in the correction.
- [Prices change between reading and confirming] → the confirmation always uses
  the list price at that moment (RN-05), as F05 does.

## Migration Plan

`prisma migrate` adds `Document.orderId` (foreign key to `Order`, `ON DELETE SET
NULL`, indexed), `Document.orderConfirmedAt`, `Document.orderConfirmedByUserId`
(foreign key to `User`), and `OrderItem.documentId` (foreign key to `Document`,
`ON DELETE SET NULL`, indexed), all nullable. Existing rows stay null. Rollback:
revert the code and drop the four columns. The migration was rewritten before
the merge (PM, 2026-12-08); a local database that applied its first version
needs `prisma migrate reset`.
