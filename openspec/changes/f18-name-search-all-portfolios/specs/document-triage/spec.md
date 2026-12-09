## MODIFIED Requirements

### Requirement: Customer options when the customer is uncertain

When no customer is identified by CNPJ, the portal SHALL look up the customer
name read in the document among the customers of every portfolio and offer
those whose legal name resembles it as options, ignoring case, accents, and
company suffixes such as "Ltda", "S.A.", "ME", and "EIRELI". A legal name
resembles the read name when every word of the read name is in it, or when every
word of a legal name of at least two words is in the read name. A customer of
the uploader's portfolio (every portfolio when the manager uploaded it, by the
shared portfolio rule of ADR 0008) SHALL be offered when either holds; a
customer of another portfolio SHALL be offered only when every word of its legal
name, of at least two words, is in the read name (PM decision of 2026-12-09,
ADR 0018). A name match MUST NOT choose the customer automatically. The options
SHALL be at most 5, each with `code`, `legalName`, `cnpj`, `motivo` (why it was
offered, in Brazilian Portuguese), and `outsidePortfolio`. When the document has
neither a matching CNPJ nor a resembling name, `customer` SHALL be null and the
options empty.

#### Scenario: A name that resembles two customers

- **WHEN** the triage ends for a PDF with no CNPJ naming "Eletro Agreste", and the customers "Eletro Agreste Ltda" and "Eletro Agreste Materiais Eletricos ME" exist in the uploader's portfolio
- **THEN** `customerCode` stays null and both appear as options, each with its `motivo`

#### Scenario: The document writes a longer name than the register

- **WHEN** the triage ends for a PDF with no CNPJ naming "Eletro Agreste Comércio de Materiais", and the customer "Eletro Agreste Ltda" exists
- **THEN** `customerCode` stays null and "Eletro Agreste Ltda" appears as an option

#### Scenario: A one-word legal name is not offered for a longer name

- **WHEN** the triage ends for a PDF with no CNPJ naming "Eletro Agreste Comércio de Materiais", and the only customer is "Eletro ME"
- **THEN** no option is offered

#### Scenario: At most five options

- **WHEN** seven customers resemble the name read in the document
- **THEN** exactly five options are returned

#### Scenario: The whole legal name offers another portfolio's customer

- **WHEN** the triage ends for a PDF uploaded by seller `V01` with no CNPJ naming "Construtora São Francisco S.A.", and "Construtora Sao Francisco SA" belongs to seller `V02`
- **THEN** `customerCode` stays null and that customer appears as an option with `outsidePortfolio: true`, and the name lookup step lists its code

#### Scenario: A longer name offers another portfolio's customer

- **WHEN** the triage ends for a PDF uploaded by seller `V01` with no CNPJ naming "Eletro Agreste Comércio de Materiais", and "Eletro Agreste Ltda" belongs to seller `V02`
- **THEN** "Eletro Agreste Ltda" appears as an option with `outsidePortfolio: true`

#### Scenario: A partial name does not offer another portfolio's customer

- **WHEN** the triage ends for a PDF uploaded by seller `V01` with no CNPJ naming "Eletro Agreste", and "Eletro Agreste Materiais Eletricos ME" belongs to seller `V02`
- **THEN** that customer is not offered, and the name lookup step does not list it

#### Scenario: A generic name lists no other portfolio

- **WHEN** the triage ends for a PDF uploaded by seller `V01` with no CNPJ naming "Eletro", and "Eletro Agreste Ltda" and "Eletro Norte Ltda" belong to seller `V02`
- **THEN** no option is offered

#### Scenario: The manager's document is offered every portfolio by name

- **WHEN** the triage ends for a PDF uploaded by the manager with no CNPJ naming "Eletro Agreste", and "Eletro Agreste Materiais Eletricos ME" belongs to seller `V02`
- **THEN** "Eletro Agreste Materiais Eletricos ME" appears as an option with `outsidePortfolio: false`

#### Scenario: Neither CNPJ nor name

- **WHEN** the triage ends for a readable PDF that names no customer and has no CNPJ
- **THEN** the document is `DONE` with `customer` null and no options

### Requirement: Customer outside the uploader's portfolio

The CNPJ lookup that identifies the customer or builds options SHALL search
every portfolio, and every lookup SHALL return only the customer's code, legal
name, CNPJ, and owning seller (PM decision of 2026-12-06, option A; ADR 0015).
The name lookup SHALL offer another portfolio's customer only under the
whole-legal-name rule of the customer options (PM decision of 2026-12-09; ADR
0018), so a partial or generic name never reveals another portfolio's customer.
When a seller's document names a customer of another portfolio, by CNPJ or by an
option the person chose, the document SHALL keep that customer, and the answer
SHALL mark it `outsidePortfolio: true` with the owning seller's code and name. A
seller MUST NOT receive the credit limit, receivables, status, or credit of that
customer from any document route, and MUST NOT confirm the order or read the
contract proposal of that document. For the manager `outsidePortfolio` SHALL
always be false. The owning seller's name SHALL be null when no portal user has
that seller code.

#### Scenario: A seller uploads another portfolio's order

- **WHEN** seller `V01` uploads an order with the CNPJ of customer `CLI-009` of seller `V02` (Bruno Lima), and the triage ends
- **THEN** the document has `customerCode` `CLI-009`, and `customer` shows `legalName`, `cnpj`, `outsidePortfolio: true`, and `seller` `{ code: "V02", name: "Bruno Lima" }`
- **AND** the answer carries no credit limit, receivable, or credit field

#### Scenario: The manager opens the same document

- **WHEN** the manager opens that document
- **THEN** `customer` shows `CLI-009` with `outsidePortfolio: false`

#### Scenario: The owning seller has no portal user

- **WHEN** the customer of the document belongs to seller code `V07` and no portal user has it
- **THEN** `customer.seller` is `{ code: "V07", name: null }`

#### Scenario: An option from another portfolio

- **WHEN** a seller's document carries the CNPJs of two customers, one of another portfolio
- **THEN** that customer may appear as an option with `outsidePortfolio: true` and no credit data

#### Scenario: A seller chooses another portfolio's customer offered by name

- **WHEN** seller `V01` chooses, among the options of a document without CNPJ, customer `CLI-009` of seller `V02` offered by its whole legal name
- **THEN** the document has `customerCode` `CLI-009`, and `customer` shows `outsidePortfolio: true` and `seller` `{ code: "V02", name: "Bruno Lima" }`, with no credit limit, receivable, status, or credit field
- **AND** confirming the order of that document answers `404`
