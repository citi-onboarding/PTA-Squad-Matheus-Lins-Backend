## Why

Sellers need to see how prices in a customer's PDF differ from the ERP catalog so they can explain changes in the order total (Task #37, F25, US-025).

## What Changes

- Preserve the original PDF unit in a nullable `printedUnit` field so consumers can recognize when the amounts use different units.
- Expose the current synchronized ERP unit price and the signed difference from the printed unit price for each proposed item.
- Expose the printed document total in cents and retain the ERP-priced proposal total and draft price rules (RN-05, RN-13).
- Keep the scope to backend proposal reads and their contract. Web, mobile, task #20, extraction, and ERP synchronization are out of scope.

## Capabilities

### New Capabilities

- `document-triage`: Add price comparison requirements alongside the F19 delta for this capability, which has yet to be consolidated under `openspec/specs/`.

### Modified Capabilities

None.

## Impact

- Business: Sellers can compare the original PDF amounts with current synchronized table prices.
- API: Add four nullable response fields to the existing order proposal and update generated OpenAPI. Existing fields, confirmation payloads, and errors keep their semantics.
- Data and integrations: No migration, dependency, or new ERP or Anthropic request.
- Security and observability: Existing authorization and logging policy apply. No new logs.
- Documentation: Update the task, OpenSpec and API contract, then record implementation evidence in the change summary.
