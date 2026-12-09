## Context

See `proposal.md` for the motivation. This change is built on
`f19-order-from-pdf` (PR #26): after a `DONE` classification the triage run can
make a second model call within the limits the classification left (6 requests,
US$ 0.03 per document), the extraction's own READ step is dropped, and the
stored result is read back with a Zod schema when the document is read. The
contract record and its rules live in the contracts module (#21, F21); its
`isCalendarDate` and the Recife "today" are there too. Modules do not import
other modules. Decisions of the task owner are in
`docs/tasks/contract-from-pdf.md`.

## Goals / Non-Goals

**Goals:**

- One extra model call per contract document; every date and number in code.
- A proposal that `POST /contracts` accepts as is once no field needs review.

**Non-Goals:**

- Saving the contract or computing its notice state (#21).
- Contracts spread over several files: amendments in another PDF are not
  merged.

## Decisions

### D1. A contract extraction call like the order one

After a `DONE` classification with type `CONTRACT`, the run calls the agent
again with the PDF, a contract instruction, a contract answer schema, no tools,
and `AI_MAX_TOKENS.extraction`, with the limits the classification left. The
order extraction (F19 D1) and this one share that path; only the prompt, the
schema, and what is stored differ. An extraction failure ends the run `FAILED`.

### D2. The model copies, the portal computes

Each field of the answer is `{ value, page, text }`, all text: `value` as
written ("12 (doze)", "28 e 56", "false"), empty with page 0 when the
contract does not state it. Amendments come as a list, each with its date and
the fields it states. The model never converts a date, adds months, or turns
reais into cents; `termsFromAnswer` parses the numbers, the renewal, and the
payment terms, and a value it cannot read is null with its excerpt kept.

The first design typed each value (number, boolean, array) as nullable. The
manual call with the real key was refused (400): structured outputs accept at
most 16 nullable or union parameters, and that schema had 24. Text-only fields
have none.

### D3. Pure date functions in the documents module

`contract-dates.ts` holds:

- `parseWrittenDate`: digits (`10/12/2025`, `10.12.2025`, `10-12-2025`) and
  words (`10 de dezembro de 2025`, `1º de março de 2026`, `primeiro de março de
2026`, `dez de dezembro de dois mil e vinte e cinco`), case and accent
  insensitive; an impossible date (31/02) or a missing year is null.
- `addTerm(start, months)`: the day with the same number N months later, or the
  first day of the following month when that month lacks it, minus one day.
  10/12/2025 + 12 = 2026-12-09; 31/01/2026 + 1 = 2026-02-28; 29/02/2028 + 12 =
  2029-02-28; 01/03/2026 + 12 = 2027-02-28.
- Plain UTC calendar arithmetic on `YYYY-MM-DD`: a calendar date has no time
  zone, so no "today" is needed. The Recife "today" of the task applies only to
  the notice state, which stays in #21.

Alternative rejected: importing `isCalendarDate` from the contracts module. It
would break module isolation for a ten-line function.

### D4. Amendments in date order

The contract's fields are the base. Amendments apply in the order of their
parsed dates, undated ones after the dated in file order; each replaces the
fields it states. An amendment with a term in months and no end extends from the
day after the current end (`addTerm(end + 1 day, N)`). `hasAmendment` is true
when the list is not empty. The excerpt of a replaced field is the amendment's.

### D5. Store what was read, build the proposal on read

The run result stores the raw answer under `contractTerms`. The service builds the proposal with the pure `buildContractProposal(terms, customerCode)` and hands it to `viewOf`, so a rule
change applies to documents already read, and a customer chosen later through
`PATCH /documents/:id/customer` appears without a new run. The service returns
null for a seller when the document's customer is outside the seller's
portfolio (task owner, option b; ADR 0015).

### D6. Review instead of errors

Every field ends either valid for `POST /contracts` or null with `needsReview`
and a Portuguese `reviewReason`: not found, impossible date, end before start,
value outside the `POST /contracts` limits (notice 0 to 3650, payment terms 1
to 365 days, distinct, at most 12; volume within an `Int`). A value the model
found but the portal cannot read keeps its excerpt and says so ("Não foi
possível ler o valor no contrato."); a volume with a multiplier in words ("R$ 50
mil", "R$ 1,5 milhão") is one of them, never read as R$ 50. The renewal reads
"sim"/"true" and "não"/"false" only: the Portuguese "no" ("no vencimento") is
not a negative. The document still ends `DONE`.

### D7. One second call for orders and contracts

The F19 extraction path takes the prompt, the instruction, and the answer
schema of the document type (`ORDER_READING`, `CONTRACT_READING`), so both
readings share the limits, the dropped READ step, and the failure handling.
The latest finished run's result is read through one `latestResult` function
by the view and both proposals.

## Risks / Trade-offs

- [Spelled-out years are rare and varied] → the parser covers the forms in
  D3; anything else goes to review with its excerpt.
- [The model may misread which amendment is latest] → the portal orders by the
  dates it parses, not by the model's order.
- [A term "counted from the signature" with no signature date] → the start is
  null and marked for review; the end then cannot be computed and is marked too.

## Migration Plan

None: no schema change. Rollback: revert the code; stored results with
`contractTerms` are ignored by older code.
