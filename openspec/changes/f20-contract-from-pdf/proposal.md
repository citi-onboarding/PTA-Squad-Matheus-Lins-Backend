## Why

The triage (F23, F18) tells the manager that a PDF is a supply contract and
whose it is, but the manager still reads the contract and types every term into
the form of #21. US-020 asks the agent to propose the record, with dates and
arithmetic done by the portal (RN-10), so the manager only checks and saves it
(task #19, F20).

## What Changes

- The triage of a document classified `CONTRACT` reads its terms in one model
  call: number, start and end dates or the term in months as written, notice
  days, automatic renewal, payment terms, minimum monthly volume, the amendments
  in the same file, and the excerpt (page and text) of each field.
- The portal converts dates written in words or digits, computes the end date
  from a term in months (start + N months − 1 day, decided on 2026-12-06),
  applies the most recent amendment, and parses the minimum volume into cents.
- `GET /documents/:id` gains `contractProposal` for a contract document, with
  exactly the fields of `POST /contracts` (#21), `endDateComputed`, and per
  field its excerpt and review mark. A missing field, an impossible date, or an
  end before the start is null and marked for review, never an error.
- A seller reading a contract whose customer belongs to another portfolio gets
  no contract proposal (ADR 0015).

Non-goals: saving the contract (`POST /contracts`, #21, called by #20); the
notice state and warnings (#21, F22); the screen (#20); order extraction (#18);
the classification and customer identification (#17); measuring the six
sample contracts (#29).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-triage`: adds the contract extraction and the contract proposal on
  the document detail. The capability is introduced by the unarchived
  `f23-agent-foundation` and extended by `f18-triage-type-customer` and
  `f19-order-from-pdf`; this delta only adds requirements.

## Impact

- **API:** additive. `GET /documents/:id` gains `contractProposal` (null unless
  the document is a contract with a finished extraction the reader may see).
  `openapi.json` regenerated. No new route.
- **Database:** none; the extracted terms stay in `AgentRun.result`.
- **Modules:** the documents module keeps its own pure date functions; it does
  not import the contracts module.
- **Security:** the proposal follows ADR 0015: no contract terms of a customer
  outside the seller's portfolio.
- **AI cost:** one extra call per contract document (`max_tokens` 2,048), within
  the per-document limits of F19. Tests use recorded answers only.
- **Documentation:** `docs/tasks/contract-from-pdf.md`,
  `docs/changes/f20-contract-from-pdf.md`, the ADR evaluation.
