---
title: "Task #37: PDF versus ERP price comparison"
date: 2026-12-11
owners: [Eduardo Feliciano]
tags: [F25, US-025, RN-05, RN-13, sprint-3]
related_specs:
  [openspec/changes/f19-order-from-pdf/specs/document-triage/spec.md]
related_adrs: [ADR-0016]
---

# Task #37: PDF versus ERP price comparison

## Objective

Give sellers the prices and totals needed to explain differences between a customer PDF and the ERP catalog. F25 (US-025) is a Could item in Sprint 3, worth 3 points and due 2026-12-11.

## Scope

### Included

- Add the original PDF unit, read-time ERP unit price, and signed price difference to each order proposal item.
- Add the PDF total while preserving the ERP-priced total and draft confirmation.

### Out of scope / Non-goals

- Web, mobile, and the task #20 triage interface.
- Changes to extraction, Anthropic requests, ERP sync, order confirmation, persistence, and dependencies.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | Each item adds required nullable string `printedUnit` and required nullable integer `erpPriceCents` and `priceDifferenceCents`. The proposal adds required nullable integer `printedTotalCents`. Missing values are represented by null. Existing fields stay available. |
| Uniqueness | Not applicable.                                                                                                                                                                                                                                                          |
| Listing    | Not applicable.                                                                                                                                                                                                                                                          |
| Update     | Not applicable.                                                                                                                                                                                                                                                          |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                          |
| Errors     | Existing document detail and draft confirmation statuses and errors apply.                                                                                                                                                                                               |

## Acceptance criteria

- [ ] Given a printed price above, below, or equal to the current ERP price, when the proposal is read, then its signed difference is positive, negative, or zero.
- [ ] Given a line without a printed price, when the proposal is read, then its ERP price is still available if linked, its difference is null, and the printed total is null.
- [ ] Given a priced line without a linked product, when the proposal is read, then its ERP price and difference are null and its printed amount contributes to the printed total when the printed quantity is usable.
- [ ] Given multiple printed lines with prices and quantities, when the proposal is read, then the printed total sums the original printed line amounts in cents. A missing or nonpositive printed quantity makes the total unavailable.
- [ ] Given an original PDF unit, when the proposal is read, then it appears in `printedUnit` and the linked ERP unit appears in `unit`. A blank original unit is null. The difference is taken in the ERP unit, converting a price per metre to a price per roll, and is null when the units cannot be compared; `PRICE_DIFFERS` is raised exactly when it is nonzero (PM decision of 2026-12-11).
- [ ] Given a catalog price updated after extraction, when the same proposal is read again, then its ERP price, difference, and ERP total reflect the update and its printed values stay stable.
- [ ] Given a PDF price that differs from the catalog price at confirmation, when a valid proposal is confirmed, then the draft uses the current catalog price (RN-05).
- [ ] Given an existing consumer of document detail, when it reads a proposal, then existing fields and alerts retain their semantics and documents without a proposal still return null.

## Technical constraints

- Compute in a pure function in `order-proposal.ts` using existing stored lines and synced catalog data.
- Keep integer cents at the API boundary (RN-13). Use the original printed quantity for the PDF amount even when the proposed quantity was converted to rolls. Round the summed PDF amount to the nearest cent if fractional printed quantities produce a fractional cent.
- Compare in the ERP unit with the unit rule already used for quantities, and derive `PRICE_DIFFERS` from the same difference. The frontend only displays the conversion (RN-19).
- Extend existing Zod response validation and regenerate OpenAPI from the same schemas.

## Context and references

- PRD, DistriLux Order Portal: US-025 (EP-08), RN-05 and RN-13.
- [Task #18 / F19](order-from-pdf.md), [change summary](../changes/f19-order-from-pdf.md), and [ADR 0016](../adr/0016-document-to-draft-order-through-an-app-port.md).
- `GET /documents/:id` and `POST /documents/:id/order-draft`.

## Pending decisions

None.
