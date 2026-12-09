## ADDED Requirements

### Requirement: Extract the terms of a contract document

When the triage classifies a readable document as `CONTRACT`, the agent SHALL
read its terms in one model answer of at most 2,048 tokens, as written in the
document and without arithmetic: the number, the start date, the end date, the
term in months, the notice in days, the automatic renewal, the payment terms in
days, the minimum monthly volume, and the amendments in the same file, each
field with the page and the text it came from. The answer SHALL be validated
like every agent answer; a document of another type SHALL NOT get a contract
extraction (F20, US-020, RN-10, RN-19).

#### Scenario: A contract document is extracted

- **WHEN** the triage of a readable PDF classified `CONTRACT` finishes
- **THEN** the document detail has a `contractProposal` whose fields carry their `source` page and text

#### Scenario: Other documents have no contract proposal

- **WHEN** the triage of a document classified `ORDER` or `OTHER` finishes
- **THEN** the document detail has `contractProposal` null and the run made no contract extraction call

#### Scenario: Invalid extraction

- **WHEN** the model's contract answer does not match the expected shape twice
- **THEN** the document ends `FAILED` with the validation error recorded and no contract proposal

### Requirement: Dates and arithmetic come from the portal

The portal SHALL convert the dates the model read, in words ("10 de dezembro de
2025", "1º de março de 2026") or in digits ("10/12/2025"), into calendar dates
`YYYY-MM-DD`. When the contract gives a term in months and no end date, the
portal SHALL compute the end as the day with the same number N months after the
start, or the next day when that month lacks it, minus one day, and SHALL set
`endDateComputed` to true. The portal SHALL parse the minimum monthly volume
into integer cents and sort the payment terms ascending.

#### Scenario: Dates written in words

- **WHEN** a contract starts on "primeiro de novembro de dois mil e vinte e cinco" or "1º de novembro de 2025" and ends on "31 de outubro de 2026"
- **THEN** the proposal has `startDate` 2025-11-01, `endDate` 2026-10-31, and `endDateComputed` false

#### Scenario: Only a term of 24 months

- **WHEN** a contract starts on 15/01/2026 and runs for 24 months with no end date
- **THEN** the proposal has `endDate` 2028-01-14 and `endDateComputed` true

#### Scenario: CF-2025-019 of Ipojuca

- **WHEN** contract CF-2025-019 runs for 12 months counted from its signature on 10/12/2025
- **THEN** the proposal has `startDate` 2025-12-10, `endDate` 2026-12-09, and `endDateComputed` true

#### Scenario: Month without the same day

- **WHEN** a contract starts on 31/01/2026 and runs for 1 month
- **THEN** the computed end is 2026-02-28

#### Scenario: Minimum volume in reais

- **WHEN** a contract asks for a minimum of "R$ 50.000,00 (cinquenta mil reais) por mês"
- **THEN** the proposal has `minimumMonthlyVolumeCents` 5000000

### Requirement: The most recent amendment applies

When the file holds amendments, the term and the conditions each amendment
states SHALL replace those of the contract, applied in the order of their dates
(or of the file when undated), so the most recent prevails; fields an amendment
does not mention SHALL keep their earlier value. An amendment that extends the
term by N months without an end date SHALL end N months after the day following
the earlier end, minus one day. `hasAmendment` SHALL be true when at least one
amendment exists.

#### Scenario: Amendment extends the term

- **WHEN** a contract ends on 2026-10-31 and its amendment extends the term to 31 de outubro de 2027
- **THEN** the proposal has `endDate` 2027-10-31 and `hasAmendment` true

#### Scenario: Amendment changes one condition only

- **WHEN** an amendment changes the payment terms and says nothing about the notice
- **THEN** the proposal has the amendment's payment terms and the contract's notice

### Requirement: Contract proposal on the document detail

The document detail of a `CONTRACT` document with a finished extraction SHALL
carry `contractProposal` with exactly the fields of `POST /contracts`
(`number`, `customerCode`, `startDate`, `endDate`, `noticeDays`, `autoRenewal`,
`paymentTermDays`, `minimumMonthlyVolumeCents`, `hasAmendment`), plus
`endDateComputed` and `fields`: for each of those fields its `source` {`page`,
`text`} or null, `needsReview`, and `reviewReason`. The customer SHALL be the
document's customer. A field the contract does not have, an impossible date, an
end before the start, or a value outside the limits of `POST /contracts` SHALL
be null and marked for review; the document SHALL still end `DONE`. A value the
model found but the portal cannot read (a number only in words, a volume with a
multiplier in words such as "R$ 50 mil") SHALL be null and marked for review
with its `source` kept. A seller
reading a document whose customer belongs to another portfolio SHALL get
`contractProposal` null (ADR 0015).

#### Scenario: Field not in the contract

- **WHEN** a contract does not state its notice
- **THEN** `noticeDays` is null and `fields.noticeDays` has `needsReview` true with a `reviewReason`

#### Scenario: Value found but not readable

- **WHEN** a contract states its notice as "trinta dias", only in words
- **THEN** `noticeDays` is null and `fields.noticeDays` has `needsReview` true and keeps its `source`

#### Scenario: Impossible date

- **WHEN** a contract starts on "31 de fevereiro de 2026"
- **THEN** `startDate` is null and marked for review, and the document ends `DONE`

#### Scenario: End before the start

- **WHEN** a contract states an end date before its start date
- **THEN** `endDate` is null and marked for review

#### Scenario: Proposal ready for POST /contracts

- **WHEN** every field was found and is valid
- **THEN** no field needs review and the proposal fields, without `endDateComputed` and `fields`, are accepted by `POST /contracts`

#### Scenario: Customer outside the seller's portfolio

- **WHEN** a seller reads a contract document whose customer belongs to another portfolio
- **THEN** `contractProposal` is null, while the manager reading the same document gets it
