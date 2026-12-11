## Context

F19 (Task #18, US-019) already stores the extracted price and quantity and links the line to a product. Each detail read loads the synchronized catalog and builds the proposal from the stored lines. The draft confirmation receives product codes and quantities and delegates pricing to Orders through the existing app adapter (ADR 0016).

## Goals / Non-Goals

**Goals:** Extend the pure proposal calculation and the existing validated response with advisory pricing data.

**Non-Goals:** Change the stored extraction, add a catalog query or network request, or change the draft write path.

## Decisions

- Use the catalog already passed to `buildProposal`. Persisting a price snapshot would make the proposal stale after synchronization and require a backfill.
- Calculate the printed total using original PDF quantities and prices. Proposed quantities can be converted to ERP units or cleared for review, so using them would distort the document total.
- Expose the original extracted unit in `printedUnit`. Use null for the existing empty or whitespace-only extraction value and preserve the original text otherwise. Using the catalog unit as a fallback would obscure the unit of the printed price.
- Compare in the ERP unit (PM decision of 2026-12-11, replacing the earlier raw subtraction). The proposal converts the printed price with the unit rule it already uses for quantities and for the alert, reports the roll length of a metre-to-roll conversion, and returns a null difference when the units cannot be compared. `PRICE_DIFFERS` is raised exactly when the difference is nonzero. One rule in one place (RN-19) keeps the screen and the alert in agreement, and the web shows the conversion without computing it.
- Extend the existing Zod proposal schema with required nullable integers and regenerate OpenAPI. A second contract or endpoint would duplicate an existing read path.

## Risks / Trade-offs

- A seller may not recognize a converted price. The web shows the printed price as printed and its conversion to the ERP unit with the roll length.
- Units that cannot be compared no longer raise `PRICE_DIFFERS`. Such lines already go to review because their quantity cannot be proposed.
- Exact-match response tests can fail when additive fields appear. Update expected shapes while asserting existing fields and null behavior.
- A catalog price can change between reading and confirming the proposal. An integration regression verifies that confirmation still uses its own current price.

## Migration Plan

Deploy the additive API response with the backend. Existing extraction records supply the input fields. Rollback is a backend code deployment and requires no data migration.
