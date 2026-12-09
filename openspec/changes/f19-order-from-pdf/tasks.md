## 1. SDD

- [x] 1.1 Fill in `docs/tasks/order-from-pdf.md` and record the task owner's decisions
- [x] 1.2 Write the proposal, the `document-triage` delta spec, the design, and these tasks
- [x] 1.3 Run `openspec validate f19-order-from-pdf --strict`
- [x] 1.4 Check the ERP unit of the roll products in the local catalog (design D3)

## 2. Red

- [x] 2.1 Developer writes the unit tests for linking, metres to rolls, grouping, and alerts (`order-proposal.test.ts`)
- [x] 2.2 Developer writes the HTTP tests for the extraction, the proposal, and the confirmation against PostgreSQL (`src/app/order-from-pdf.integration.test.ts`), with extraction answers derived from a recorded response (no billed call; the real call is task 5.2)
- [x] 2.3 The same file covers `Order.documentId`, the new draft, and the completed draft in PostgreSQL
- [x] 2.4 Run the tests and confirm they fail for the expected reasons; `pnpm exec tsc --noEmit` clean
- [ ] 2.5 Checkpoint with the PM on the Red tests

## 3. Green

- [x] 3.1 Migration for `Order.documentId`
- [x] 3.2 Extraction answer schema, instruction, and the second agent call (design D1)
- [x] 3.3 Linking, roll lengths, grouping, and alerts (design D2 to D4)
- [x] 3.4 Proposal on `GET /documents/:id`, schemas, and OpenAPI
- [x] 3.5 `OrderDrafting` port, `draftFromDocument` in the orders module, wiring in `src/app`, and `POST /documents/:id/order-draft` (design D5 to D7)
- [x] 3.6 Run the new tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` (typecheck, lint, tests, strict OpenSpec validation, OpenAPI check), `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`
- [x] 5.2 Manual test with the real key on fictional PDFs, within US$ 0.50, with confirmation
- [x] 5.3 Write `docs/changes/f19-order-from-pdf.md`, evaluate the ADR, update the indexes
- [x] 5.4 Review with `citi-review-change` and fix what belongs to this task
- [x] 5.5 Prepare the pull request with `citi-prepare-pr`; commit, push, and open it after confirmation
- [x] 5.6 PM review fixes (2026-12-08), tests first: the confirmation recorded on the document (`Document.orderId`, `orderConfirmedAt`, `orderConfirmedByUserId`, `OrderItem.documentId`), atomic against repeated and simultaneous confirmations; a price per metre compared per roll
