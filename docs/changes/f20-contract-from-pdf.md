---
change_id: f20-contract-from-pdf
date: 2026-12-07
status: in-progress
owners: [thiagoac07]
tags: [f20, us-020, rn-10, rn-11, rn-19, documents, contracts, ai]
related_adrs: [ADR-0014, ADR-0015, ADR-0016]
openspec_change: openspec/changes/f20-contract-from-pdf/
---

# Contract PDF becomes a proposed record

## Objective

The triage (F23, F18) told the manager that a PDF is a supply contract and
whose it is, but the manager still read it and typed every term into the
contract form of #21. Task #19 (F20, US-020) makes the agent read the contract
and the portal propose the record, with dates and arithmetic done by the code
(RN-10), so the manager checks it and saves it through `POST /contracts`.

## Change made

- **Contract reading.** After a readable document is classified `CONTRACT`,
  the triage run makes one more model call (`max_tokens` 2,048, no tools) on the
  path F19 added for orders, with its own prompt and answer schema. Every field
  comes as text with its page and excerpt (`{ value, page, text }`), empty when
  the contract does not state it; amendments come as a list.
- **Parsing in code.** `termsFromAnswer` turns the text into numbers, the
  renewal, and the payment terms. `contract-dates.ts` reads dates in digits and
  in words (including spelled-out days and years) and computes the end of a term
  in months (start + N months − 1 day; the next day when the month lacks it).
  `contract-proposal.ts` parses reais into cents, applies amendments in date
  order, and checks the limits of `POST /contracts`.
- **Proposal on read.** `GET /documents/:id` gains `contractProposal`: the
  fields of `POST /contracts`, `endDateComputed`, and per field its `source`,
  `needsReview`, and `reviewReason`. The customer is the document's (F18). A
  seller reading a contract whose customer belongs to another portfolio gets
  null (task owner's decision, ADR 0015).
- **One path for both readings.** The second call takes the prompt, the
  instruction, and the schema of the document type; the latest run result is
  read through one `latestResult` function.

## Resulting behavior

- A contract PDF ends `DONE` with a proposal: CF-2025-019 (12 months from
  10/12/2025) ends on 2026-12-09 with `endDateComputed` true; a 24-month term
  from 15/01/2026 ends on 2028-01-14; 31/01 + 1 month ends on 28/02.
- Dates in words ("1º de março", "primeiro de março", "dez de dezembro de dois
  mil e vinte e cinco") become `YYYY-MM-DD`.
- The most recent amendment's term and conditions apply, and `hasAmendment` is
  true; an amendment that extends by N months counts from the day after the
  earlier end.
- A field not found, an impossible date, an end before the start, or a value
  outside the limits of `POST /contracts` is null and marked for review with a
  Portuguese reason; the document still ends `DONE`.
- A proposal with no field for review is accepted by `POST /contracts` as is.
- Orders and other documents have `contractProposal` null.

## Impact

- **API:** additive. `DocumentDetail.contractProposal`; no new route.
  `openapi.json` regenerated (`pnpm openapi:check` clean inside `pnpm verify`).
- **Database:** none; the reading stays in `AgentRun.result` (`contractTerms`).
- **Modules:** the documents module keeps its own date functions; it imports no
  other module.
- **AI cost:** one extra call per contract document. The manual check with the
  real key cost about US$ 0.0014 (4,960 input and 1,480 output tokens). A first
  attempt was refused with a 400 and not billed (see notes).
- **Existing tests:** `documents.test.ts` now feeds an empty, zero-usage contract
  reading after each contract answer (its checks are unchanged). Two F19 tests
  assumed a contract makes no second call: one now checks that a contract gets
  no order extraction, the other gets the contract reading it now asks for.
- **Branch:** built on `feat/f19-order-from-pdf` (PR #26); this pull request
  targets that branch until #26 merges.

## Validations executed

All on 2026-12-07, Windows, Node 26, with `ANTHROPIC_API_KEY` and
`ERP_API_KEY` empty except for the manual call.

| Phase    | Command                                                                                                             | Result                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Red      | `pnpm exec vitest run src/modules/documents/contract-dates.test.ts src/modules/documents/contract-proposal.test.ts` | `Tests 54 failed (54)`, `Error: Not implemented`; `pnpm exec tsc --noEmit` clean                       |
| Red      | `pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-from-pdf.integration.test.ts`          | `Tests 7 failed (7)`: no `contractProposal`; the invalid answer still ended `DONE`                     |
| Green    | the unit files; the contract and order integration files                                                            | `Tests 34 passed (34)`, `Tests 20 passed (20)`; `Tests 26 passed (26)`                                 |
| Green    | `pnpm verify`                                                                                                       | exit 0: `Tests 1039 passed (1039)`, `Totals: 24 passed, 0 failed (24 items)`                           |
| Refactor | `pnpm verify`; the two integration files                                                                            | exit 0, `Tests 1039 passed (1039)`; `Tests 26 passed (26)`                                             |
| Manual   | `node --import tsx scripts/record-ai-fixtures.ts f20` (real key)                                                    | first `400 invalid_request_error` (24 union parameters, limit 16); after the fix `200 end_turn`        |
| Manual   | the text-to-terms tests, then the integration file with the real fixture                                            | `Tests 6 failed \| 20 passed (26)` before the code, `Tests 26 passed (26)` after; `Tests 8 passed (8)` |
| Gates    | `pnpm format:check`                                                                                                 | `All matched files use Prettier code style!`                                                           |
| Gates    | `pnpm verify`                                                                                                       | exit 0: `Tests 1048 passed (1048)`, architecture `Tests 3 passed (3)`, `Totals: 24 passed, 0 failed`   |
| Gates    | `pnpm build`                                                                                                        | exit 0                                                                                                 |
| Gates    | `pnpm test:coverage`                                                                                                | thresholds met; statements 96.84 %, lines 96.91 % (the repository measures `src/shared` only)          |
| Gates    | `pnpm test:integration`                                                                                             | `Test Files 20 passed \| 1 skipped (21)`, `Tests 277 passed \| 11 skipped (288)`                       |
| Spec     | `pnpm exec openspec validate f20-contract-from-pdf --strict`                                                        | `Change 'f20-contract-from-pdf' is valid`                                                              |

PM review on 2026-12-08, after merging `main` (Dockerfile fix only, no
conflict), same environment:

| Phase | Command                                                                | Result                                                                     |
| ----- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Red   | `pnpm exec vitest run src/modules/documents/contract-proposal.test.ts` | `Tests 4 failed \| 31 passed (35)`: "R$ 50 mil", "no vencimento", excerpt  |
| Green | `pnpm exec vitest run src/modules/documents/`                          | `Tests 110 passed (110)`                                                   |
| Green | the contract and order integration files (new `OTHER` case)            | `Tests 28 passed (28)`                                                     |
| Gates | `pnpm format:check`; `pnpm verify`                                     | clean; exit 0, `Tests 1054 passed (1054)`, `Totals: 24 passed, 0 failed`   |
| Gates | `pnpm test:coverage`; `pnpm build`                                     | thresholds met (statements 96.84 %); exit 0                                |
| Gates | `pnpm test:integration`                                                | `Test Files 20 passed \| 1 skipped (21)`, `Tests 278 passed \| 11 skipped` |

Not tested: the client's six sample contracts (measured in #29); a scanned
contract; amendments in a separate PDF.

## Related artifacts

- Task: `docs/tasks/contract-from-pdf.md`
- Proposal: `openspec/changes/f20-contract-from-pdf/proposal.md`
- Specification: `openspec/changes/f20-contract-from-pdf/specs/document-triage/spec.md`
- Design: `openspec/changes/f20-contract-from-pdf/design.md`
- Tasks: `openspec/changes/f20-contract-from-pdf/tasks.md`
- ADR: Not applicable. The change adds an additive response field and a second
  reading on the path F19 created; the cross-module and data-contract decisions
  were made in ADR 0016, no new dependency or provider enters, and no security
  or compatibility invariant changes (the portfolio rule follows ADR 0015).
  Related: ADR 0014, ADR 0015, ADR 0016.

## Usage

The triage screen (#20) reads `contractProposal` from `GET /documents/:id`,
shows the fields marked for review with their excerpts, and sends the corrected
fields (without `endDateComputed` and `fields`) with `documentId` to
`POST /contracts`.

## Implementation notes

- The Red tests used contract answers derived from a recorded response, so no
  billed call was needed before the code; the real reading is kept as the
  fixture `extraction-contract-terms` and covered by a test.
- PM review fixes (2026-12-08), tests first: a volume with a multiplier in
  words ("R$ 50 mil") was read as R$ 50 and is now marked for review; a renewal
  answer with the Portuguese "no" ("sim, no vencimento") was read as false; a
  value found but unreadable lost its excerpt and said "not found", and now
  keeps the excerpt with its own reason. The `OTHER` scenario gained a test.
- Review fix: a term written in years ("1 (um) ano", "2 anos") was read as
  months; it now counts twelve months a year, with three tests added first.
- The first answer schema typed each value as nullable; the real call was
  refused because structured outputs accept at most 16 nullable or union
  parameters. Text-only fields fixed it; `termsFromAnswer` was added test first
  (`Tests 6 failed`, then passed). Future AI schemas should keep unions under
  that limit.
