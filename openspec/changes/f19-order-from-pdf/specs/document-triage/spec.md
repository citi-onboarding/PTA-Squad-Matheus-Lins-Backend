## ADDED Requirements

### Requirement: Extract the lines of an order document

When the triage classifies a readable document as `ORDER`, the agent SHALL
extract every order line in one model answer of at most 2,048 tokens: the
description, the printed product code or null, the quantity or null, the unit
as printed, the printed unit price in cents or null, and the excerpt of the line
(page number and text as printed). The answer SHALL be validated like every
agent answer; a document of another type SHALL NOT be extracted (F19, US-019,
RN-19).

#### Scenario: An order document is extracted

- **WHEN** the triage of a readable PDF classified `ORDER` finishes
- **THEN** the document detail has a `proposal` with one item per printed line, each with its `source` page and text

#### Scenario: Other documents have no proposal

- **WHEN** the triage of a document classified `CONTRACT` or `OTHER` finishes
- **THEN** the document detail has `proposal` null and the run made no extraction call

#### Scenario: Invalid extraction

- **WHEN** the model's extraction answer does not match the expected shape twice
- **THEN** the document ends `FAILED` with the validation error recorded and no proposal

### Requirement: Link each line to the catalog

The portal, not the model, SHALL link each extracted line to a catalog product
(RN-10) against the catalog synchronized from the ERP: first by the printed
code, then by the description, ignoring case and accents, linking a line by
description only when exactly one active product has every significant word
of it. Each lookup SHALL be recorded as a run
step between the agent's steps and the conclusion. A line with no matching
active product SHALL be marked `needsReview` with a `reviewReason` and SHALL
have `quantity` null.

#### Scenario: Eight catalog items

- **WHEN** an order PDF lists 8 items of the catalog
- **THEN** the proposal shows the 8 items, each with its `productCode`, its quantity, and its PDF excerpt

#### Scenario: Item without a matching product

- **WHEN** a line names a product the catalog does not have
- **THEN** the item has `productCode` null, `quantity` null, `needsReview` true, and a `reviewReason`

#### Scenario: Inactive product

- **WHEN** a line matches a product that is inactive in the ERP
- **THEN** the item keeps the `productCode`, has `quantity` null and `needsReview` true, and the proposal has a `PRODUCT_INACTIVE` alert for it

#### Scenario: Lookups are steps

- **WHEN** a user reads a document whose order lines were linked
- **THEN** the run's steps show each product lookup with what was searched and the codes found, before the conclusion

### Requirement: Convert metres to rolls

A line printed in metres for a product sold in rolls SHALL be converted in code
with the configured roll length (flexible cable 100 m, corrugated conduit 50 m,
LED strip 5 m), always rounded up; the excerpt SHALL keep the original text. A
line whose unit fits neither the product's unit nor a configured conversion, or
whose quantity is not a positive integer after conversion, SHALL be marked
`needsReview` with `quantity` null.

#### Scenario: Cable in metres

- **WHEN** a line reads "200 m de cabo flexível" and the cable is sold in rolls
- **THEN** the proposed quantity is 2, the unit is the product's, and the excerpt shows "200 m de cabo flexível"

#### Scenario: Rounded up

- **WHEN** a line asks for 120 m of corrugated conduit sold in rolls of 50 m
- **THEN** the proposed quantity is 3

#### Scenario: Unit that does not fit

- **WHEN** a line is printed in boxes for a product sold by unit
- **THEN** the item has `quantity` null, `needsReview` true, and a `reviewReason` naming the unit

### Requirement: Group the lines of one product

Lines linked to the same product SHALL appear next to each other in the
proposal, and the proposal SHALL carry a `DUPLICATE_PRODUCT` alert asking the
seller to confirm the sum. The draft SHALL hold the product once (RN-06).

#### Scenario: Same product on two lines

- **WHEN** an order PDF lists the same product on two lines
- **THEN** the two items appear together and the proposal has a `DUPLICATE_PRODUCT` alert with the summed quantity

### Requirement: Order proposal with alerts computed by the portal

The document detail of an `ORDER` document with a finished extraction SHALL
carry `proposal`: `customerCode` (the document's customer or null), `items`,
`alerts` [{`kind`, `message`, `productCode`}], and `totalCents`, the sum of the
proposed quantities at the ERP list price (RN-04, RN-05). The alerts SHALL be
computed by the portal from the ERP data at the time of reading: `CUSTOMER_NOT_ACTIVE`,
`CREDIT_LIMIT_EXCEEDED` when the total is above the available limit of the shared
credit rule (RN-01, ADR 0008), `OVERDUE_RECEIVABLES`, `PRODUCT_INACTIVE`,
`PRICE_DIFFERS` when the printed price differs from the ERP price (a price
printed per metre on a line converted to rolls is compared per roll), and
`DUPLICATE_PRODUCT`. A customer outside the reader's portfolio SHALL NOT expose
its credit through the alerts (ADR 0015): the customer alerts are omitted for
that reader.

#### Scenario: Blocked customer over the limit with overdue receivables

- **WHEN** the document's customer is blocked, has overdue receivables, and the proposal total is above the available limit
- **THEN** the proposal has the `CUSTOMER_NOT_ACTIVE`, `OVERDUE_RECEIVABLES`, and `CREDIT_LIMIT_EXCEEDED` alerts

#### Scenario: Printed price different from the ERP

- **WHEN** a line's printed price differs from the product's ERP price
- **THEN** the item has a `PRICE_DIFFERS` alert and the total uses the ERP price

#### Scenario: Price per metre on a line converted to rolls

- **WHEN** 120 m of conduit are printed at R$ 1,49 per metre and the ERP sells the 50 m roll at R$ 74,50
- **THEN** the item has no `PRICE_DIFFERS` alert

#### Scenario: No customer yet

- **WHEN** the order document has no customer
- **THEN** the proposal has `customerCode` null and no customer alert

#### Scenario: Customer outside the seller's portfolio

- **WHEN** a seller reads an order document whose customer belongs to another portfolio
- **THEN** the proposal has no customer or credit alert

### Requirement: Confirm the proposal into a draft order

`POST /documents/:id/order-draft` SHALL take `items` [{`productCode` or null,
`quantity` or null}], the proposal as the seller corrected it; an item without a
product or a quantity is still marked for review and turn the proposal into a draft order for the document's
customer, through the order draft rules of F05: list prices (RN-05), one line
per product (RN-06), at most 50 items, quantities from 1 to 9999. Lines of the
same product in the body SHALL be summed. When the user has no editable draft
for the customer, the portal SHALL create one with `source` `PDF`; when one
exists, the portal SHALL add the items to it, summing quantities, keep its
source, and say so in the answer (`completedExisting` true). The document SHALL
record the order it was confirmed into (`orderId`), who confirmed it, and when;
each order line the confirmation creates SHALL record the document that brought
its product (`documentId`), and a line that already existed keeps its origin.
A document SHALL become an order only once: the confirmation SHALL mark the
document confirmed and write the draft in one transaction, only if the document
was not confirmed yet, so a repeated or simultaneous confirmation answers 409
and changes nothing. A document stays confirmed after its draft is removed; to
order it again, the seller uploads the PDF again (PM, 2026-12-08). Nothing
SHALL be sent to the ERP. The uploader may
confirm, and so may the manager; the answer SHALL be the order with
`completedExisting`.

#### Scenario: New draft from the PDF

- **WHEN** the seller who uploaded an order document confirms its proposal
- **THEN** the answer is 200, a `DRAFT` order with `source` `PDF`, the items at list price, and the document linked exists, and no ERP call was made

#### Scenario: Completing an existing draft

- **WHEN** the seller already has a draft for the customer and confirms the proposal
- **THEN** the items are added to that draft with summed quantities, its source is unchanged, and the answer has `completedExisting` true

#### Scenario: Grouped lines are summed

- **WHEN** the body lists the same product twice with 2 and 3
- **THEN** the draft has the product once with quantity 5

#### Scenario: Invalid items

- **WHEN** the body has an item still marked for review (no product or no quantity), a quantity that is not an integer above zero, an inactive product, or more than 50 products
- **THEN** the answer is 422 and no order is created or changed

#### Scenario: Document that cannot be confirmed

- **WHEN** the document is not `ORDER`, has no customer, or was already confirmed
- **THEN** the answer is 409 and no order is created or changed

#### Scenario: Two documents complete one draft

- **WHEN** the seller confirms document A, then document B of the same customer into the same draft, then A again
- **THEN** the third confirmation answers 409, the quantities are unchanged, both documents point to the draft, and each line points to the document that brought its product

#### Scenario: Simultaneous confirmations

- **WHEN** the same document is confirmed twice at the same moment
- **THEN** one confirmation answers 200, the other 409, and the items are added once

#### Scenario: Draft removed after the confirmation

- **WHEN** the draft a document was confirmed into is removed and the document is confirmed again
- **THEN** the answer is 409; the document keeps its confirmation with `orderId` null

#### Scenario: Another seller's document or customer

- **WHEN** a seller confirms a document another seller uploaded, or a document whose customer belongs to another portfolio
- **THEN** the answer is 404 and no order is created or changed

#### Scenario: Roles without orders

- **WHEN** a finance or admin user confirms a proposal
- **THEN** the answer is 403
