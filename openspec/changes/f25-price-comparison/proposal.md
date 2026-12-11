## Why

Sellers need to see how prices in a customer's PDF differ from the ERP catalog so they can explain changes in the order total (Task #37, F25, US-025).

## What Changes

- Preserve the original PDF unit in a nullable `printedUnit` field so the web can show the printed price as printed.
- Expose the printed price converted to the ERP unit, the roll length of a metre-to-roll conversion, the current synchronized ERP unit price, and the signed difference in the ERP unit for each proposed item. The `PRICE_DIFFERS` alert follows that difference, so the unit rule lives only in the backend (RN-19, PM decision of 2026-12-11).
- Expose the printed document total in cents and retain the ERP-priced proposal total and draft price rules (RN-05, RN-13).
- Keep the scope to backend proposal reads and their contract. Web, mobile, task #20, extraction, and ERP synchronization are out of scope.

## Capabilities

### New Capabilities

- `document-triage`: Add price comparison requirements alongside the F19 delta for this capability, which has yet to be consolidated under `openspec/specs/`.

### Modified Capabilities

None.

## Impact

- Business: Sellers can compare the original PDF amounts with current synchronized table prices.
- API: Add six nullable response fields to the existing order proposal and update generated OpenAPI. Existing fields, confirmation payloads, and errors keep their semantics. `PRICE_DIFFERS` is no longer raised when the units cannot be compared, a case that already sends the item to review.
- Data and integrations: No migration, dependency, or new ERP or Anthropic request.
- Security and observability: Existing authorization and logging policy apply. No new logs.
- Documentation: Update the task, OpenSpec and API contract, then record implementation evidence in the change summary.
