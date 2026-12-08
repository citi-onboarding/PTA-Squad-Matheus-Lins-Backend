---
change_id: f19-order-from-pdf
date: 2026-12-07
status: in-progress
owners: [thiagoac07]
tags:
  [f19, us-019, rn-01, rn-04, rn-05, rn-06, rn-10, rn-19, documents, orders, ai]
related_adrs: [ADR-0007, ADR-0008, ADR-0014, ADR-0015, ADR-0016]
openspec_change: openspec/changes/f19-order-from-pdf/
---

# Order PDF becomes a draft checked against the ERP

## Objective

The triage (F23, F18) told a seller that a PDF is an order and whose it is, but
the seller still typed every item into a draft by hand. Task #18 (F19, US-019)
turns an order PDF into a proposal checked against the ERP and, once the seller
confirms it, into a draft order that follows the Sprint 2 flow. The agent never
sends anything to the ERP.

## Change made

- **Extraction.** After a readable document is classified `ORDER`, the triage
  run makes one more model call (`max_tokens` 2,048, no tools) that lists each
  printed line: description, printed code, quantity, unit, printed price, and
  the excerpt (page and text). The call runs with the limits the classification
  left for the document (6 requests and US$ 0.03 in total); the adapter gained
  optional per-run limits, reports the requests it sent, and sends no tool list
  when a run has none.
- **Linking in code (RN-10).** `order-lines.ts` links each line to the
  synchronized catalog: an equal printed code first, then a description whose
  significant words, compared without case or accents, all belong to exactly
  one active product. Each lookup is a run step (`product_lookup_code`,
  `product_lookup_description`).
- **Metres to rolls.** `roll-lengths.ts` holds 100 m (flexible cable), 50 m
  (corrugated conduit), and 5 m (LED strip); a line in metres for a product sold
  in `RL` converts with rounding up. Any other unit mismatch goes to review.
- **Proposal on read.** `GET /documents/:id` gains `proposal` for an order
  document: items with `needsReview` and `reviewReason`, alerts, and the total at
  the ERP list price. It is computed when the document is read, so prices,
  product status, and credit follow the ERP, and a customer chosen later gets
  its alerts without a new run.
- **Confirmation.** `POST /documents/:id/order-draft` takes the corrected items.
  The documents module asks for the draft through a port (`OrderDrafting`) that
  `src/app` serves with the orders module: `OrderDraftService.draftFromDocument`
  finds or creates the user's draft for the customer and adds the items with
  the F05 rules (`planAdd`) in one transaction.
- **Migration.** `Document.orderId` (`ON DELETE SET NULL`), `orderConfirmedAt`,
  `orderConfirmedByUserId`, and `OrderItem.documentId` (`ON DELETE SET NULL`),
  all nullable. They replaced `Order.documentId` in the PM review of 2026-12-08:
  with one document per order, a second PDF completing the same draft erased the
  first link, and the first PDF could be confirmed again, doubling quantities.

## Resulting behavior

- An order PDF ends `DONE` with a proposal: each line linked to a product with
  its quantity and excerpt, or marked for review with no quantity.
- "200 m de cabo flexível" is proposed as 2 rolls; the excerpt keeps the text.
- Lines of the same product sit together, with a `DUPLICATE_PRODUCT` alert that
  gives the sum.
- Alerts: `CUSTOMER_NOT_ACTIVE`, `OVERDUE_RECEIVABLES`, `CREDIT_LIMIT_EXCEEDED`
  (shared credit rule, ADR 0008), `PRODUCT_INACTIVE`, `PRICE_DIFFERS`. The total
  always uses the ERP price. A seller reading a customer of another portfolio
  gets no customer or credit alert (ADR 0015).
- Contracts and other documents have `proposal` null and make no extraction
  call. An invalid extraction answer twice ends the document `FAILED`.
- Confirming creates a `DRAFT` order with `source` `PDF`, the items at list
  price, and the document linked; with an existing draft for the customer, the
  items are added to it (quantities summed, source kept) and the answer says
  `completedExisting: true`. Repeated products in the body are summed.
- A PDF becomes an order only once (PM, 2026-12-08). The document records the
  order, who confirmed it, and when (`orderId`, `orderConfirmedBy`,
  `orderConfirmedAt` on the detail); each line the confirmation creates records
  its document (`documentId` on the order items). The confirmation marks the
  document with `UPDATE ... WHERE "orderConfirmedAt" IS NULL` in the same
  transaction as the items, so a repeated or simultaneous confirmation answers
  409 and changes nothing. A document stays confirmed after its draft is
  removed; to order it again, the seller uploads the PDF again.
- A price printed per metre on a line converted to rolls is compared per roll,
  so it raises `PRICE_DIFFERS` only when it really differs.
- Errors: 422 for an item still for review, a quantity that is not a positive
  integer, an inactive or unknown product, more than 50 products, or a customer
  that is not active; 409 for a document that is not an order, has no customer,
  or was already confirmed; 404 for another seller's document or a customer of
  another portfolio; 403 for finance and admin.

## Impact

- **API:** additive. `DocumentDetail.proposal`, `orderId`, `orderConfirmedBy`,
  `orderConfirmedAt`, `documentId` on order items (`GET /orders/:id` too), and
  the new route;
  `openapi.json` regenerated (`pnpm openapi:check` clean inside `pnpm verify`).
- **Database:** migration `20261207120000_order_document`, rewritten before the
  merge; a local database that applied its first version needs
  `prisma migrate reset`. Existing rows keep the new columns null. Rollback:
  revert the code and drop the four columns.
- **Modules:** no module imports another; `src/app/document-order-drafting.ts`
  maps the order rules' errors to the statuses of this route (every item
  problem is 422 here, as the task contract says, while the item routes answer
  400 for a quantity).
- **AI cost:** one extra call per order document. The manual check with the
  real key cost about US$ 0.0008 (2,865 input and 818 output tokens on Claude
  Haiku 5.5); every test runs on recorded answers.
- **Existing tests:** `documents.test.ts` now feeds an empty, zero-usage
  extraction after each order answer, so its checks are unchanged;
  `orders.test.ts` and `order-tracking.test.ts` got a refusing stub of the new
  repository method and `documentId: null` on their lines; the F05 model test
  (`order-model.integration.test.ts`) lists `OrderItem.documentId` and its
  foreign key.
- **Known limit** (design): the whole catalog is read per run and per proposal
  (60 products locally).

## Validations executed

All on 2026-12-07, Windows, Node 26, on the final code (rerun after the review fix), with `ANTHROPIC_API_KEY` and
`ERP_API_KEY` empty.

| Phase    | Command                                                                                                 | Result                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Red      | `pnpm exec vitest run src/modules/documents/order-proposal.test.ts`                                     | `Tests 16 failed (16)`, each `Error: Not implemented`; `pnpm exec tsc --noEmit` clean                                 |
| Red      | `pnpm exec vitest run --config vitest.integration.config.ts src/app/order-from-pdf.integration.test.ts` | `Tests 15 failed \| 2 passed (17)`: no `proposal`, route 404, document `DONE` without extraction                      |
| Green    | the two commands above                                                                                  | `Tests 16 passed (16)`; `Tests 17 passed (17)` after fixing one Red fixture (see notes)                               |
| Green    | `pnpm verify`                                                                                           | exit 0: `Test Files 49 passed (49)`, `Tests 985 passed (985)`, `Totals: 23 passed, 0 failed (23 items)`               |
| Refactor | `pnpm verify`; the integration file                                                                     | exit 0, `Tests 985 passed (985)`; `Tests 17 passed (17)`                                                              |
| Manual   | `node --import tsx scripts/record-ai-fixtures.ts f19` (real key, one call)                              | 200 `end_turn`, 5 lines read as printed, freight left out; about US$ 0.0008; then `Tests 18 passed (18)`              |
| Gates    | `pnpm format:check`                                                                                     | `All matched files use Prettier code style!`                                                                          |
| Gates    | `pnpm verify`                                                                                           | exit 0: `Tests 985 passed (985)`, architecture `Tests 3 passed (3)`, `Totals: 23 passed, 0 failed (23 items)`         |
| Gates    | `pnpm build`                                                                                            | exit 0                                                                                                                |
| Gates    | `pnpm test:coverage`                                                                                    | `Tests 985 passed (985)`; statements 96.84 %, branches 93.33 %, functions 97.7 %, lines 96.91 %                       |
| Gates    | `pnpm test:integration`                                                                                 | `Test Files 19 passed \| 1 skipped (20)`, `Tests 269 passed \| 11 skipped (280)` (the skipped file needs the ERP key) |
| Spec     | `pnpm exec openspec validate f19-order-from-pdf --strict`                                               | `Change 'f19-order-from-pdf' is valid`                                                                                |

PM review on 2026-12-08, after merging `main` (Dockerfile fix only, no
conflict), same environment:

| Phase | Command                                                                   | Result                                                                                                    |
| ----- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Red   | `pnpm exec vitest run src/modules/documents/order-proposal.test.ts`       | `Tests 1 failed \| 16 passed (17)`: a price per metre raised `PRICE_DIFFERS`                              |
| Red   | `pnpm exec vitest run --config vitest.integration.config.ts` (order file) | `Tests 6 failed \| 16 passed (22)`: A confirmed again (200), two simultaneous 200s, no `Document.orderId` |
| Green | the unit file; the order and the F05 model integration files              | `Tests 17 passed (17)`; `Tests 47 passed (47)`                                                            |
| Gates | `pnpm format:check`; `pnpm verify`                                        | clean; exit 0, `Tests 986 passed (986)`, `Totals: 23 passed, 0 failed`                                    |
| Gates | `pnpm test:coverage`; `pnpm build`                                        | thresholds met (statements 96.84 %); exit 0                                                               |
| Gates | `pnpm test:integration`                                                   | `Test Files 19 passed \| 1 skipped (20)`, `Tests 272 passed \| 11 skipped (283)`                          |

Not tested: the client's 18 documents (task #29); a scanned order PDF; a
multi-page order.

## Related artifacts

- Task: `docs/tasks/order-from-pdf.md`
- Proposal: `openspec/changes/f19-order-from-pdf/proposal.md`
- Specification: `openspec/changes/f19-order-from-pdf/specs/document-triage/spec.md`
- Design: `openspec/changes/f19-order-from-pdf/design.md`
- Tasks: `openspec/changes/f19-order-from-pdf/tasks.md`
- ADRs: 0016 (created by this change: the document becomes a draft through a
  port served in `src/app`, and the order keeps `documentId`), 0007 (order data
  model), 0008 (shared credit and portfolio rules), 0014 (triage agent), 0015
  (customer outside the portfolio)

## Usage

The triage screen (#20) reads `proposal` from `GET /documents/:id`, lets the
seller fix the items marked for review, and sends them to
`POST /documents/:id/order-draft`; the answer's `order.id` opens the draft in
the existing order screens. To change a roll length, edit
`src/modules/documents/roll-lengths.ts`.

## Implementation notes

- The Red tests use extraction answers derived from a recorded response
  (`withAnswerText`), so no billed call was needed before the code existed; the
  real call came at the manual check and is kept as the fixture
  `extraction-order-lines`.
- One Red test used the recorded scanned contract, whose customer belongs to
  another portfolio, to expect 409; the specified order of checks answers 404
  first. The test now uses a contract of the seller's own customer.
- PM review fixes (2026-12-08), tests first: the "already confirmed" check
  moved from `Order.documentId` to the document, marked atomically with the
  items (A then B then A answers 409; simultaneous confirmations let one
  through; a removed draft keeps the document confirmed), and each line records
  its document; a price printed per metre is compared per roll.
- Review fix: the confirmation route serialized its answer with `parse`, so a
  mismatch would have answered 400; it now uses `safeParse` and fails as a 500,
  like the other document routes. A test for the manager confirming a
  seller's document was added (19 tests in the PostgreSQL file).
- The description lookup does not reuse the agent tool's `queryProducts`
  (`contains`, accent-sensitive); see design D2.
