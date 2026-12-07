## 1. SDD

- [x] 1.1 Write the task, proposal, document-triage delta spec, design, and tasks for F18 #17 (US-018, RN-08, RN-10, RN-19)
- [x] 1.2 Run `pnpm exec openspec validate f18-triage-type-customer --strict`
- [x] 1.3 Draft ADR 0015 (option A against option B, what the seller sees and does not see) so the PM can review it early

## 2. Red

- [x] 2.1 Add the image-only page builder and the new fictional PDFs to `tests/support/fictional-pdf.ts`: text order with a formatted CNPJ, scanned contract, two similar customer names without CNPJ, and a corrupted file starting with `%PDF-`
- [x] 2.2 Extend `scripts/record-ai-fixtures.ts` and, after the user approves the estimated cost (cap US$ 0.50), record the new F18 cases once (US$ 0.004); the F23 fixtures stay, since the adapter tests keep their own answer schema and the HTTP tests reuse only the recorded tool call
- [x] 2.3 Developer writes unit tests for the pure customer-matching function: CNPJ with and without punctuation, a CNPJ that matches no customer, two CNPJ matches as options, name matching ignoring case, accents, and suffixes, the 5-option cap, ranking, `motivo` texts, and neither CNPJ nor name
- [x] 2.4 Developer writes unit tests for the adapter's `unreadable_document` failure reason from the recorded corrupted-PDF response, and that other API errors keep the F23 outcome
- [x] 2.5 Developer writes HTTP tests with in-memory repositories and recorded responses for every scenario: `ORDER`, `CONTRACT`, and `OTHER` with `typeReason`; identification by CNPJ; options by name; lookups as `TOOL_CALL` steps in order; `outsidePortfolio` with the owning seller for a seller and false for the manager, seller name null without a portal user, and no credit field in any document answer; `PATCH` 200 with `confirmedBy` and `confirmedAt`, 422, 409 for an identified and for an already chosen customer, 404, 400, 401, and 403 for FINANCE and ADMIN; `UNREADABLE` with "Não foi possível ler este arquivo" for a blank and for a corrupted file; a type outside the list failing validation twice
- [x] 2.6 Developer writes integration tests on Testcontainers Postgres: the identification lookup returns customers of every portfolio with only code, legal name, CNPJ, seller code, and seller name; finishing a run writes `type` and `customerCode`; the conditional choice update records `confirmedBy` and `confirmedAt` and refuses a second choice
- [x] 2.7 Add stubs with the final signatures (schemas, matching function, repository methods, route) that reject with "Not implemented", so tests fail on assertions
- [x] 2.8 Run the new unit and HTTP tests and confirm they fail on assertions; run the integration tests with Docker and confirm they fail on assertions
- [x] 2.9 Checkpoint with the PM on the Red tests before Green (marked done by the user on 2026-12-06)

## 3. Green

- [x] 3.1 Extend the triage answer schema and prompt (type, reason, CNPJs, customer name; no instruction to query the customer)
- [x] 3.2 Implement the customer-matching function and the identification lookup in the repository
- [x] 3.3 Record the lookups as steps and write `type`, `customerCode`, and the options when the run finishes; map `readable: false` and `unreadable_document` to `UNREADABLE` with the message
- [x] 3.4 Add the adapter's `unreadable_document` failure reason
- [x] 3.5 Extend `GET /documents/:id` with `typeReason`, `customer`, and `customerOptions`, computing `outsidePortfolio` with the shared portfolio rule
- [x] 3.6 Implement `PATCH /documents/:id/customer` (schemas, service, route) and regenerate `openapi.json`
- [x] 3.7 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green (the Refactor did not touch the repository, so only the documents integration file was rerun; the full integration suite ran green in Green)

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [ ] 5.2 Measure one real run on a fictional order and on a fictional scanned contract (at most 2 model requests each and the recorded cost), after the user approves it
- [x] 5.3 Finish ADR 0015, write `docs/changes/f18-triage-type-customer.md` from the template, and update both indexes
- [x] 5.4 Review the change with `citi-review-change` and against the task text and acceptance criteria
- [x] 5.5 Open the pull request and notify the PM (Matheus) with its link for the ADR 0015 review before the merge

## 6. Peer review follow-up (pull request review, 2026-12-07)

- [x] 6.1 Red: unit tests in `customer-match.test.ts` for a customer stored with a punctuated CNPJ, a document name longer than the legal name, a one-word legal name not offered for a longer name, and the ranking across both directions
- [x] 6.2 Green: reduce the stored CNPJ to its digits and match names in both directions (two-word minimum for the second) in `customer-match.ts`
- [x] 6.3 Refactor if needed, run the gates once, record the evidence, and update `docs/changes/f18-triage-type-customer.md`

## 7. Name options within the uploader's portfolio (PM decision, 2026-12-07)

- [x] 7.1 Update the delta spec: the name lookup offers only the uploader's portfolio (every portfolio for the manager); the CNPJ lookup still crosses portfolios
- [x] 7.2 Red: unit tests for the name scope and for a CNPJ outside it; HTTP tests for a seller's and the manager's name-only document and for a CNPJ option of another portfolio (`evidence/name-scope-red.txt`)
- [x] 7.3 Green: `matchCustomer` takes the predicate the service builds from `canAccessCustomer` (`evidence/name-scope-green.txt`)
- [x] 7.4 Update ADR 0015, design D2, the proposal, the task, and the change summary; run the gates
