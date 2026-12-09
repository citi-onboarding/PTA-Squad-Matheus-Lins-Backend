---
title: "Contract PDF becomes a proposed record (F20, #19)"
date: 2026-12-07
owners: [thiagoac07]
tags: [f20, us-020, rn-10, rn-11, rn-19, documents, contracts, ai]
related_specs:
  [
    openspec/changes/f23-agent-foundation/specs/document-triage/spec.md,
    openspec/changes/f18-triage-type-customer/specs/document-triage/spec.md,
    openspec/changes/f19-order-from-pdf/specs/document-triage/spec.md,
    openspec/changes/f21-contracts/,
  ]
related_adrs: [ADR-0014, ADR-0015, ADR-0016]
---

# Contract PDF becomes a proposed record (F20, #19)

## Objective

The triage (F23, F18) says that a PDF is a supply contract and whose it is, but
the manager still reads it and types every term into the contract form of #21.
This task makes the agent read the contract and propose the record: number,
customer, term, notice, renewal, payment terms, and minimum volume, considering
amendments. Dates and arithmetic come from the code, never from the model. The
manager checks the proposal and saves it through `POST /contracts` (#21, US-020).

## Scope

### Included

- A contract extraction step for a document classified `CONTRACT`: number,
  start date, end date or term in months, notice in days, automatic renewal,
  payment terms, minimum monthly volume, the amendments in the same file, and
  the excerpt (page and text) of each field.
- Dates written in words or digits converted by the code.
- The end date computed by the code when the contract gives only the term in
  months: the day with the same number N months later (or the next day when
  that month lacks it) minus one day. 10/12/2025 + 12 months = 09/12/2026;
  31/01 + 1 month = 28/02.
- An amendment in the same file: the term and conditions of the most recent
  amendment apply, with `hasAmendment = true`.
- The proposal uses exactly the fields of `POST /contracts` (#21), plus
  `endDateComputed`, the excerpt of each field, and the review marks.

### Out of scope / Non-goals

- Saving the contract: `POST /contracts` (#21), called by the screen (#20).
- The notice deadline state and warnings (#21, F22).
- The screen (#20).
- Order extraction (#18) and the classification or customer identification
  (#17).
- Measuring the six sample contracts (#29).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Proposal: `number`, `customerCode`, `startDate`, `endDate` (`YYYY-MM-DD`, as `POST /contracts`), `endDateComputed` (boolean), `noticeDays`, `autoRenewal`, `paymentTermDays` (ascending integers), `minimumMonthlyVolumeCents`, `hasAmendment`, and per field its `source` {`page`, `text`} and review mark. A field not found is null and marked for review. |
| Uniqueness | Not applicable: #21 refuses a repeated number when saving.                                                                                                                                                                                                                                                                                                    |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                               |
| Update     | Not applicable: the proposal is not stored as a contract.                                                                                                                                                                                                                                                                                                     |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                               |
| Errors     | An impossible date, or an end before the start, becomes a field marked for review, never a 500.                                                                                                                                                                                                                                                               |

## Acceptance criteria

- [ ] Given a contract with start and end written in words, when the triage finishes, then both dates appear in the proposal as calendar dates.
- [ ] Given a contract with only a 24-month term, when the triage finishes, then the end date is computed by the code and marked as computed.
- [ ] Given contract CF-2025-019 (Ipojuca: 12 months from the signature on 10/12/2025), when the triage finishes, then the end is 2026-12-09 and `endDateComputed` is true.
- [ ] Given a contract with an amendment that extends the term, when the triage finishes, then the amendment's end applies and `hasAmendment` is true.
- [ ] Given a field that is not in the contract, when the triage finishes, then it is null and marked for review.
- [ ] Given an impossible date or an end before the start, when the triage finishes, then the field is marked for review and the document ends `DONE`.
- [ ] Given a document that is not a contract, when the triage finishes, then it has no contract proposal and no contract extraction call.
- [ ] Given the six sample contracts, when the triage finishes, then the dates match the answer key in at least five (measured in #29).

## Technical constraints

- Date arithmetic in a pure function with edge tests (month ends, leap years).
- Time zone America/Recife for "today".
- Only the Anthropic HTTP is simulated in tests.
- One extraction call whenever the PDF fits (`max_tokens` 2,048), within the
  per-document limits (6 requests, US$ 0.03); dates and arithmetic in code.
  Manual tests with the real key: at most US$ 0.50 in total.
- Modules do not import other modules: the documents module keeps its own date
  functions instead of importing the contracts module.

## Context and references

- PRD: US-020, RN-10, RN-11, RN-19.
- End rule decided on 2026-12-06 from the client's contracts: five of the six
  samples that carry both dates end on the eve of the anniversary (01/11/2025 to
  31/10/2026, 01/12/2025 to 30/11/2026, 16/11/2025 to 15/11/2026, 15/01/2026 to
  14/01/2027, 01/03/2026 to 28/02/2027).
- Depends only on #16; the tests create the document already classified
  `CONTRACT`. Built on the branch of #18 (`feat/f19-order-from-pdf`, PR #26),
  which added the second model call and the per-document limits.
- `POST /contracts` (#21, `src/modules/contracts/contracts.schemas.ts`).

## Pending decisions

None. Decided by the task owner on 2026-12-07:

- **Who sees the contract proposal:** everyone who sees the document, except a
  seller reading a document whose customer belongs to another portfolio, who
  gets no contract proposal (option b, in line with ADR 0015).
- **Branch:** built on `feat/f19-order-from-pdf` (PR #26), which already has the
  second model call and the per-document limits.
- **Date format:** the proposal carries `YYYY-MM-DD`, as `POST /contracts`
  accepts; the screen (#20) shows dd/mm/aaaa.

Accepted by the PM on 2026-12-08, in the review of PR #27: the date format
above, the portfolio rule above, and an amendment that extends the term by N
months without a date counting from the day after the earlier end.
