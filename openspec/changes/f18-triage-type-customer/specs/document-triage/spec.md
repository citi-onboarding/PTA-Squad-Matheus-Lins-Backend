## ADDED Requirements

### Requirement: Classify the document type

When a run ends with a readable document, the document SHALL have a `type` of
`ORDER`, `CONTRACT`, or `OTHER`, and the detail SHALL show a `typeReason` in
Brazilian Portuguese of at most two sentences (US-018). Text PDFs and image-only
(scanned) PDFs SHALL be classified alike.

#### Scenario: An order PDF with text

- **WHEN** the triage ends for a text PDF of a purchase order
- **THEN** the document is `DONE` with `type` `ORDER` and a non-empty `typeReason`

#### Scenario: A scanned contract

- **WHEN** the triage ends for an image-only PDF of a supply contract
- **THEN** the document is `DONE` with `type` `CONTRACT` and a non-empty `typeReason`

#### Scenario: A document that is neither an order nor a contract

- **WHEN** the triage ends for a readable PDF of a delivery complaint
- **THEN** the document is `DONE` with `type` `OTHER` and a non-empty `typeReason`

### Requirement: Identify the customer by CNPJ

The portal, not the model, SHALL decide the customer (RN-10). A customer SHALL be
identified only when a CNPJ read in the document, reduced to its digits, equals
the `cnpj`, also reduced to its digits, of exactly one customer synchronized
from the ERP, whether the document or the ERP writes it with or without
punctuation. The identified customer SHALL be
stored as the document's `customerCode` with no confirming user. A CNPJ that
matches no customer SHALL be ignored. When CNPJs in the document match more than
one customer, no customer SHALL be identified and each match SHALL become an
option. Each lookup SHALL be recorded as a `TOOL_CALL` step of the run.

#### Scenario: An order with the customer's CNPJ

- **WHEN** the triage ends for an order PDF with "CNPJ: 11.222.333/0001-81" and the customer `CLI-001` has CNPJ `11222333000181`
- **THEN** the document is `DONE` with `type` `ORDER`, `customerCode` `CLI-001`, `confirmedBy` null, and no options

#### Scenario: A CNPJ written without punctuation

- **WHEN** the triage ends for a PDF with "CNPJ 11222333000181" and the customer `CLI-001` has that CNPJ
- **THEN** the document has `customerCode` `CLI-001`

#### Scenario: A customer stored with a punctuated CNPJ

- **WHEN** the triage ends for a PDF with "CNPJ 11222333000181" and the ERP sent the customer `CLI-001` with CNPJ `11.222.333/0001-81`
- **THEN** the document has `customerCode` `CLI-001`

#### Scenario: A CNPJ that is not a customer is ignored

- **WHEN** the document shows the customer's CNPJ and DistriLux's own CNPJ, which no customer has
- **THEN** the customer of the first CNPJ is identified

#### Scenario: Two customers' CNPJs in one document

- **WHEN** the document shows the CNPJs of customers `CLI-001` and `CLI-002`
- **THEN** `customerCode` stays null and both customers appear as options

#### Scenario: The lookups appear as steps

- **WHEN** a user opens a document whose customer was identified by CNPJ
- **THEN** the run shows a `READ` step, a `TOOL_CALL` step for the CNPJ lookup with summaries of its input and output, and a `CONCLUSION` step, in that order

### Requirement: Customer options when the customer is uncertain

When no customer is identified by CNPJ, the portal SHALL look up the customer
name read in the document among the customers of the uploader's portfolio
(every portfolio when the manager uploaded it, by the shared portfolio rule of
ADR 0008) and offer those whose legal name resembles it as options, ignoring case, accents, and company suffixes such as "Ltda", "S.A.",
"ME", and "EIRELI". A legal name resembles the read name when every word of the
read name is in it, or when every word of a legal name of at least two words is
in the read name. A name match MUST NOT choose the customer automatically. The
options SHALL be at most 5, each with `code`, `legalName`, `cnpj`, `motivo` (why
it was offered, in Brazilian Portuguese), and `outsidePortfolio`. When the
document has neither a matching CNPJ nor a resembling name, `customer` SHALL be
null and the options empty.

#### Scenario: A name that resembles two customers

- **WHEN** the triage ends for a PDF with no CNPJ naming "Eletro Agreste", and the customers "Eletro Agreste Ltda" and "Eletro Agreste Materiais Eletricos ME" exist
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

#### Scenario: A name does not offer another portfolio's customer

- **WHEN** the triage ends for a PDF uploaded by seller `V01` with no CNPJ naming "Eletro Agreste", and "Eletro Agreste Ltda" belongs to seller `V02`
- **THEN** no option is offered, and the name lookup step finds no customer

#### Scenario: The manager's document is offered every portfolio by name

- **WHEN** the triage ends for a PDF uploaded by the manager with no CNPJ naming "Eletro Agreste", and "Eletro Agreste Ltda" belongs to seller `V02`
- **THEN** "Eletro Agreste Ltda" appears as an option

#### Scenario: Neither CNPJ nor name

- **WHEN** the triage ends for a readable PDF that names no customer and has no CNPJ
- **THEN** the document is `DONE` with `customer` null and no options

### Requirement: Customer outside the uploader's portfolio

The CNPJ lookup that identifies the customer or builds options SHALL search
every portfolio, and every lookup SHALL return only the customer's code, legal
name, CNPJ, and owning seller (PM decision of 2026-12-06, option A; ADR 0015).
The name lookup stays within the uploader's portfolio (PM decision of
2026-12-07), so a name alone never reveals another portfolio's customer. When a
seller's document names a customer of another portfolio, the document SHALL keep
that customer, and the answer SHALL mark it `outsidePortfolio: true` with the
owning seller's code and name. A seller MUST NOT receive the credit limit,
receivables, or credit of that customer from any document route. For the manager
`outsidePortfolio` SHALL always be false. The owning seller's name SHALL be null
when no portal user has that seller code.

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

### Requirement: Choose the customer among the options

`PATCH /documents/:id/customer` with `{ customerCode }` SHALL let the seller who
uploaded the document or the manager choose the customer among the options of
the document's latest run. On success the document SHALL keep that customer,
record the user as `confirmedBy` and the time as `confirmedAt`, and the answer
SHALL be `200` with the document detail. The checks SHALL apply in this order: a
document the user may not see MUST get `404`; a document that already has a
customer, identified by CNPJ or chosen before, MUST get `409`; a code that is not
among the options MUST get `422`. In every error case nothing SHALL change.

#### Scenario: The person chooses an option

- **WHEN** the seller who uploaded a document with options `CLI-003` and `CLI-004` sends `{ "customerCode": "CLI-004" }`
- **THEN** the answer is `200`, the document has `customerCode` `CLI-004`, `confirmedBy` is that seller, and `confirmedAt` is the time of the choice

#### Scenario: A code outside the options

- **WHEN** the seller sends `{ "customerCode": "CLI-777" }` for that document
- **THEN** the answer is `422` and the document is unchanged

#### Scenario: The document already has a customer

- **WHEN** a user sends a choice for a document whose customer was identified by CNPJ, or chosen before
- **THEN** the answer is `409` and the document is unchanged

#### Scenario: Another seller's document

- **WHEN** a seller sends a choice for a document another seller uploaded
- **THEN** the answer is `404`, the same as for an unknown document

#### Scenario: The manager chooses for a seller's document

- **WHEN** the manager sends a valid option for a document a seller uploaded
- **THEN** the answer is `200` and `confirmedBy` is the manager

#### Scenario: An invalid body

- **WHEN** a user sends `{}` or a blank `customerCode`
- **THEN** the answer is `400` and the document is unchanged

### Requirement: Unreadable documents

A document whose pages have no legible content, or whose file cannot be
processed as a PDF, SHALL end `UNREADABLE`, with no type and no customer, and its
run SHALL record the error "Não foi possível ler este arquivo". It MUST NOT end
`FAILED` for that reason.

#### Scenario: A corrupted file

- **WHEN** the triage ends for a file that starts with `%PDF-` but whose content is corrupted
- **THEN** the document is `UNREADABLE` and its run error is "Não foi possível ler este arquivo"

#### Scenario: A blank page

- **WHEN** the triage ends for a PDF with one blank page
- **THEN** the document is `UNREADABLE` and its run error is "Não foi possível ler este arquivo"

## MODIFIED Requirements

### Requirement: Document access by role

The document routes SHALL require a signed-in user and SHALL be available only
to sellers and the manager (RN-08). Finance and admin MUST get `403` on every
document route. A seller MUST see only the documents they uploaded; the manager
SHALL see every document. A document the user may not see MUST get the same
`404` as an unknown document. The stored PDF content MUST NOT be returned by
these routes.

#### Scenario: No session

- **WHEN** a request without a valid session calls `POST /documents`, `GET /documents`, `GET /documents/:id`, or `PATCH /documents/:id/customer`
- **THEN** the answer is `401`

#### Scenario: Finance and admin are refused

- **WHEN** a finance or admin user calls any of the four document routes
- **THEN** the answer is `403` and nothing is stored

#### Scenario: A seller opens another seller's document

- **WHEN** a seller calls `GET /documents/:id` for a document another seller uploaded
- **THEN** the answer is `404`, the same as for an id that does not exist

#### Scenario: An invalid id

- **WHEN** a user calls `GET /documents/abc` or `PATCH /documents/abc/customer`
- **THEN** the answer is `400`

### Requirement: Read a document with its agent runs

`GET /documents/:id` SHALL return the listing fields plus `confirmedBy` and
`confirmedAt` (null until a person chooses the customer), `typeReason` (or
null), `customer` (or null), `customerOptions`, and `runs`. `customer` SHALL
have `code`, `legalName`, `cnpj`, `outsidePortfolio`, and `seller` (`code` and
`name`, or null), and never credit data. `customerOptions` SHALL be the options
of the latest finished run, possibly none. Each run SHALL have `id`, `model`,
`startedAt`, `finishedAt`, `durationMs`, `inputTokens`, `outputTokens`,
`estimatedCostMicroUsd`, `result` (or null), `error` (or null), and its `steps`
in order, each with `position`, `kind` (`READ`, `TOOL_CALL`, `TOOL_REFUSED`,
`CONCLUSION`, or `NOTE`), `tool` (or null), `inputSummary`, `outputSummary`, and
`at`.

#### Scenario: A finished run shows each step

- **WHEN** a user opens a document whose run read the document, queried customers, and concluded
- **THEN** the run lists a `READ` step, a `TOOL_CALL` step for the customer query with summaries of its input and output, and a `CONCLUSION` step, in that order

#### Scenario: A document still waiting for the agent

- **WHEN** a user opens a document that is `RECEIVED` or `PROCESSING`
- **THEN** the answer is `200` with that status, `typeReason` null, `customer` null, no options, and the runs recorded so far

#### Scenario: A classified document with its customer

- **WHEN** a user opens a document classified as `ORDER` with customer `CLI-001`
- **THEN** the answer shows `type` `ORDER`, its `typeReason`, and `customer` with `code` `CLI-001`, its legal name, CNPJ, `outsidePortfolio`, and owning seller

### Requirement: The agent uses only the RN-19 tools

The agent SHALL read the document only as the portal hands it over once at the
start of a run, recorded as a `READ` step, and SHALL be offered only these
tools: query customers, query receivables, query products, and query contracts
in the portal; propose an order draft; propose a contract; suggest a forward. No tool
SHALL send to the ERP, save, approve, or change portal data; the proposal tools
only record what was proposed. A request for any other tool MUST be refused,
recorded as a `TOOL_REFUSED` step with the requested name, answered to the model
as refused, and the run SHALL continue without it. The agent's queries MUST see
only what the uploader may see: a seller's own portfolio, and every customer for
the manager (RN-08). The only exception is the portal's own customer
identification after the agent answers, whose CNPJ lookup searches every
portfolio for identification data only (see "Customer outside the uploader's portfolio").

#### Scenario: A tool outside the list is refused

- **WHEN** the model asks for a tool named `approve_order` during a run
- **THEN** a `TOOL_REFUSED` step records `approve_order`, nothing is approved or changed, and the run goes on to its conclusion

#### Scenario: Queries are limited to the uploader's portfolio

- **WHEN** the agent queries customers for a document uploaded by a seller whose portfolio holds customer `CLI-A` but not `CLI-B`
- **THEN** the query answers with `CLI-A` and never with `CLI-B`

#### Scenario: The manager's document sees every customer

- **WHEN** the agent queries customers for a document uploaded by the manager
- **THEN** the query may answer with customers of any portfolio

#### Scenario: A proposal changes no data

- **WHEN** the model calls the order draft proposal tool
- **THEN** a `TOOL_CALL` step records the proposal and no order is created

### Requirement: The agent's answer is validated

The agent's final answer SHALL be validated against the expected format: whether
the document is readable, a short summary, the instructions noted, the document
type and its reason, the CNPJs read, and the customer name read. When the answer
does not match, the system SHALL ask the model once more; when the second answer
does not match either, the run SHALL end with the validation error recorded, no
result stored, and the document `FAILED`.

#### Scenario: Two invalid answers in a row

- **WHEN** the model returns an answer outside the format, and again after being asked once more
- **THEN** the run ends with the error recorded, `result` is null, and the document is `FAILED`

#### Scenario: An invalid answer corrected on the retry

- **WHEN** the model returns an answer outside the format and then a valid one
- **THEN** the run stores the valid result and the document is `DONE` or `UNREADABLE`

#### Scenario: A type outside the list

- **WHEN** the model answers the type `INVOICE` twice in a row
- **THEN** the run ends `FAILED` with the validation error recorded

### Requirement: AI failures never reach the user as errors

When the AI cannot be used — no key configured, an Anthropic API error, a
timeout, or a run that exceeds its turn limit — the run SHALL end with the error
recorded and the document `FAILED`, except when the API refuses the file because
it cannot be processed as a PDF, which ends `UNREADABLE` (see "Unreadable
documents"). No request SHALL answer `500` because of an AI failure, and the key
MUST never appear in a response, a recorded error, or a log (RN-14).

#### Scenario: The AI key is not configured

- **WHEN** a document is uploaded while `ANTHROPIC_API_KEY` is not set
- **THEN** the upload answers `201` and the document becomes `FAILED` with an error saying the AI is not configured

#### Scenario: The Anthropic API fails

- **WHEN** the Anthropic API answers with an error unrelated to the file during a run
- **THEN** the document becomes `FAILED` with the error recorded and the key does not appear in it

#### Scenario: The model keeps asking for tools

- **WHEN** the model asks for tools on every turn until the run's turn limit
- **THEN** the run ends `FAILED` with an error saying the turn limit was reached
