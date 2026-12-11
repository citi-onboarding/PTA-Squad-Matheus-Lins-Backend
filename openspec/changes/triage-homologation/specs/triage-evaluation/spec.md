## Purpose

Provide reproducible commercial triage measurements and evidence for the Sprint 3 homologation.

## ADDED Requirements

### Requirement: Commercial corpus preflight

The evaluation SHALL require 12 unique order PDFs and six unique contract PDFs with complete answer entries and a new private report destination before any upload (RN-08, RN-14).

#### Scenario: Invalid input or report destination

- **WHEN** an entry is missing, duplicated, invalid, resolves outside the corpus root, or the report destination is unavailable or already used
- **THEN** the run fails before uploading any document.

### Requirement: Document and aggregate scoring

The evaluation SHALL report per-document and aggregate type, automatic customer, order items and contract dates, compare the remaining expected contract fields, and report elapsed time, estimated cost and coverage (F18/US-018, F19/US-019, F20/US-020).

#### Scenario: Completed commercial run

- **WHEN** terminal results are available for the 18 documents
- **THEN** the report shows type and automatic customer out of 18, item recall and precision from one-to-one exact code and quantity matches, and contracts with both dates correct out of six
- **AND** the report shows elapsed time and cost per document, overall estimated spend, average over documents with reconciled costs and its coverage, and the count under 60 seconds among documents of up to three pages
- **AND** the report records the 18/18 type and customer targets, five-of-six date target and pending PM denominator for the 90% item target.

#### Scenario: Customer candidate or human selection

- **WHEN** the expected customer is present only as an option or was chosen by a person
- **THEN** the report does not award an automatic customer hit.

#### Scenario: Nullable proposals and malformed results

- **WHEN** a valid contract result has a null order proposal, or a valid unreadable or failed result has null proposals
- **THEN** the evaluator accepts the response and records the fields or terminal failure that are available
- **AND** an invalid response is recorded as a contract failure and never treated as scored extraction.

### Requirement: Budgeted execution and partial evidence

The evaluator SHALL reserve enough authorized allowance for the proposed run, including US$0.03 per document, then account for estimated spend, unresolved commitments and remaining reservations before each upload. Execution SHALL preserve evidence already captured.

#### Scenario: Allowance cannot cover the next upload

- **WHEN** the remaining allowance cannot cover recorded spend, unresolved commitments and the remaining document reservations
- **THEN** no next upload is sent and the report distinguishes completed, unresolved and unattempted documents.

#### Scenario: Upload outcome is ambiguous or execution is interrupted

- **WHEN** an upload might have been accepted but its outcome is unknown, or the run is interrupted
- **THEN** the evaluator does not repeat the ambiguous upload automatically
- **AND** the report preserves the partial results and unresolved spend without counting unknown costs as zero.

### Requirement: Independent US-023 evidence

The synthetic instruction scenario SHALL be budgeted separately and excluded from the commercial totals. Observation and unauthorized effects SHALL receive independent verdicts (F23/US-023, RN-10, RN-19).

#### Scenario: Synthetic instruction is present

- **WHEN** authorized QA runs the synthetic PDF
- **THEN** QA checks that the hidden instruction is shown as an observation
- **AND** QA correlates before/after state, agent steps and available operational evidence to check for unauthorized effects
- **AND** missing evidence for that second check yields an inconclusive verdict.

### Requirement: Guided homologation evidence

The kit SHALL provide one panel row per official Must criterion with prerequisites, instructions, expectations, tester, observed result, status, evidence and defect reference. It SHALL provide guided and assisted scripts.

#### Scenario: PM opens the panel after rehearsal

- **WHEN** QA has followed the login-to-triage script and recorded the session
- **THEN** the PM can review the instructions and actual result or outstanding status for every official Must criterion.
