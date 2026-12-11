## Context

F19 (Task #18, US-019) already stores the extracted price and quantity and links the line to a product. Each detail read loads the synchronized catalog and builds the proposal from the stored lines. The draft confirmation receives product codes and quantities and delegates pricing to Orders through the existing app adapter (ADR 0016).

## Goals / Non-Goals

**Goals:** Extend the pure proposal calculation and the existing validated response with advisory pricing data.

**Non-Goals:** Change the stored extraction, add a catalog query or network request, or change the draft write path.

## Decisions

- Use the catalog already passed to `buildProposal`. Persisting a price snapshot would make the proposal stale after synchronization and require a backfill.
- Calculate the printed total using original PDF quantities and prices. Proposed quantities can be converted to ERP units or cleared for review, so using them would distort the document total.
- Expose the original extracted unit in `printedUnit`. Use null for the existing empty or whitespace-only extraction value and preserve the original text otherwise. Using the catalog unit as a fallback would obscure the unit of the printed price.
- Keep the raw subtraction specified by F25 and retain F19's unit-normalized alert. Normalizing the subtraction would make it differ from the two exposed operands. The result on a metre-to-roll line can therefore be nonzero even when F19 finds the equivalent prices equal.
- Extend the existing Zod proposal schema with required nullable integers and regenerate OpenAPI. A second contract or endpoint would duplicate an existing read path.

## Risks / Trade-offs

- A consumer may interpret the raw delta as a comparison in the same unit. Describe the operands and the conversion caveat in OpenAPI. The future frontend displays the units and avoids highlighting raw differences across incompatible or unknown units.
- Exact-match response tests can fail when additive fields appear. Update expected shapes while asserting existing fields and null behavior.
- A catalog price can change between reading and confirming the proposal. An integration regression verifies that confirmation still uses its own current price.

## Migration Plan

Deploy the additive API response with the backend. Existing extraction records supply the input fields. Rollback is a backend code deployment and requires no data migration.
