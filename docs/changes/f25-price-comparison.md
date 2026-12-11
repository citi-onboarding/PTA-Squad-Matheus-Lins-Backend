---
change_id: f25-price-comparison
date: 2026-12-11
status: in-progress
owners: [Eduardo Feliciano]
tags: [F25, US-025, RN-05, RN-13, document-triage]
related_adrs: [ADR-0016]
openspec_change: openspec/changes/f25-price-comparison/
---

# PDF versus ERP proposal prices

## Objective

Give sellers the backend data needed to explain differences between prices printed in a customer PDF and the synchronized ERP catalog (Task #37, F25, US-025).

## Change made

The existing document detail read builds advisory comparison fields from the stored extraction and the synchronized catalog. The same Zod schema validates the response and generates the OpenAPI contract. The PDF total uses original extracted line quantities, including those of unlinked items.

## Resulting behavior

- Each linked item receives the current synchronized ERP table price at read time. A subsequent sync can change the ERP price, arithmetic difference, and ERP total on the next read.
- A missing operand produces a null price difference, and equal prices in the same unit produce zero.
- The printed total uses original PDF quantities and prices, rounding once at the end. An item with no printed price or no positive printed quantity makes the total null.
- The `PRICE_DIFFERS` alert keeps its unit normalization. The existing ERP `totalCents` still uses eligible proposed quantities, and draft confirmation prices items at the current ERP table price.

## Impact

- API: Additive fields on the existing order proposal within `GET /documents/:id`. Existing endpoints, authorization, response fields, and null proposals retain their semantics.
- Data and operations: No migration, dependency, logging change, or new request to the ERP or Anthropic. Deploy and roll back with the backend version.
- Web: The contract below supports the subsequent Web task. The Web work is outside this delivery.
- ADR evaluation: Not applicable. The additive response fields and pure computation are local to document triage and reversible with the backend. The existing draft adapter remains governed by ADR 0016.

## Validations executed

| Command                                                                                       | Result                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run src/modules/documents/order-proposal.test.ts src/app/documents.test.ts` | 115 passed in Refactor. [Evidence](../../openspec/changes/f25-price-comparison/evidence/refactor-results.md)                                                                                                                                 |
| `pnpm test:integration src/app/order-from-pdf.integration.test.ts`                            | 24 passed with disposable PostgreSQL and synthetic model responses.                                                                                                                                                                          |
| `pnpm format:check`                                                                           | All matched files use Prettier code style.                                                                                                                                                                                                   |
| `pnpm verify`                                                                                 | Passed. 1341 tests, 3 architecture tests, strict validation of 36 OpenSpec items, and OpenAPI and skills checks passed.                                                                                                                      |
| `pnpm test:coverage`                                                                          | 1341 passed. Coverage included 96.85% statements, 93.33% branches, 97.72% functions, and 96.92% lines.                                                                                                                                       |
| `pnpm build`                                                                                  | Passed, including typecheck and TypeScript compilation.                                                                                                                                                                                      |
| `pnpm test:integration`                                                                       | 422 passed, 11 skipped, and 4 F05 order-model assertions failed. All four failures reproduced on clean `origin/develop` at `328be79`. [Baseline evidence](../../openspec/changes/f25-price-comparison/evidence/consolidation-integration.md) |
| `pnpm openapi:check`                                                                          | Passed.                                                                                                                                                                                                                                      |
| `pnpm exec openspec validate f25-price-comparison --strict --no-interactive`                  | Passed.                                                                                                                                                                                                                                      |
| `pnpm test:container`                                                                         | Not applicable to the additive response contract.                                                                                                                                                                                            |

[Red evidence](../../openspec/changes/f25-price-comparison/evidence/red-results.md) and [Green evidence](../../openspec/changes/f25-price-comparison/evidence/green-results.md) include the open and resolved unit comparison results. Compatibility with `origin/develop` at `328be79` was checked in an isolated combined tree. Typecheck, OpenAPI drift, and all 32 proposal unit tests passed.

## Related artifacts

- [Task #37](../tasks/price-comparison.md)
- [OpenSpec proposal](../../openspec/changes/f25-price-comparison/proposal.md), [capability delta](../../openspec/changes/f25-price-comparison/specs/document-triage/spec.md), [design](../../openspec/changes/f25-price-comparison/design.md), and [tasks](../../openspec/changes/f25-price-comparison/tasks.md)
- [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md)
- [Generated OpenAPI](../../openapi.json)

## Usage

Read the following fields when the document detail has an order proposal. All four keys are present in their respective objects, with explicit nulls where the value is unavailable.

| Field                                   | Type            | Meaning                                                                                                                                                        |
| --------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proposal.items[].printedUnit`          | string or null  | Original PDF unit text as extracted. Null for an empty or whitespace-only unit.                                                                                |
| `proposal.items[].erpPriceCents`        | integer or null | Linked catalog product's synchronized list price at read time, in cents. Null when the linked catalog record is unavailable.                                   |
| `proposal.items[].priceDifferenceCents` | integer or null | Literal `printedPriceCents - erpPriceCents`. Null when either operand is missing.                                                                              |
| `proposal.printedTotalCents`            | integer or null | Sum of printed unit price times original PDF quantity, rounded once to integer cents. Null when any line lacks a printed price or a positive printed quantity. |

Show `printedPriceCents` with `printedUnit` and `erpPriceCents` with the linked ERP `unit`. Display amounts in Brazilian reais (RN-13). Highlight the arithmetic delta as a commercial price divergence only when the units are known and compatible.

## Implementation notes

PM visibility for Task #37. The task owner approved exposing `printedUnit` on 2026-12-11 to preserve the card's literal subtraction and the original printed price. For a 50 m roll, 149 cents per metre corresponds to 7450 cents per roll. The API returns the raw difference of -7301 cents alongside both units, while the existing normalized `PRICE_DIFFERS` alert stays clear. This subtraction across unlike units does not establish a commercial divergence. Present each original price with its unit and suppress the raw divergence highlight on such lines.
