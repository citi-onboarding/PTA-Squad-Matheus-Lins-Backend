---
change_id: f07-order-submission
date: 2026-12-02
status: in-progress
owners: []
tags: [F07, US-007, RN-05, RN-07, RN-12, orders, erp]
related_adrs: [ADR-0011]
openspec_change: openspec/changes/f07-order-submission/
---

# Submit an order to the ERP without duplicate creation

## Objective

Let an authorized sales user submit a credit-checked order at current ERP
prices and recover its original receipt after a lost response.

## Change made

Added the submit route and the ERP product and order adapters. The portal
commits the submission key and serialized body before dispatch and records
acceptance, amounts, and status history atomically. The refactor moved
receipt validation and ERP payload mapping into a separate module.

## Resulting behavior

- Price changes require review, also on Try again. `confirmPrices: true`
  confirms the latest review; an optional `priceReviewId` must match it.
- Credit, customer, and ERP availability blocks answer 422 with `reason`.
- The current portfolio, customer status, and credit are checked before dispatch.
- A verified receipt supplies the ERP number and stored amounts.
- Timeout, unusable receipt, ambiguous 422, and failed local finalization retain
  the original key and payload. A definitive ordinary refusal reopens the draft
  and clears the identity.
- An interrupted SUBMITTING or a refused order with an editable sibling requires
  reconciliation. The portal preserves its records.

## Impact

Adds `POST /orders/:id/submit`, its generated OpenAPI contract, and an additive
migration. Approved retries reuse the original key and bytes. ERP retention
and key scope remain external risks.
The application rollback can leave the additive columns in place to retain
unresolved submissions. ERP keys and payloads are excluded from diagnostic
errors and user-facing responses.

## Validations executed

Commands used the pinned pnpm 12.5.1.

- `pnpm format:check` passed.
- `pnpm verify` passed with 342 tests, 3 dedicated architecture tests, typecheck,
  lint, OpenAPI, and strict OpenSpec validation of 12 items.
- `pnpm test:integration` passed with 153 tests and 11 preexisting live-ERP
  tests skipped because real ERP configuration was unset.
- `pnpm test:coverage` passed with 97.41% line and 97.08% branch coverage
  in the configured shared-code scope.
- `pnpm build` and `pnpm openapi:check` passed.
- `pnpm test:container` built the runtime and migration images, applied five
  migrations, and passed the production container smoke test.

The integration run was repeated with V8 coverage scoped to
`src/modules/orders/**/*.ts` and excluding test files. It passed 153 tests.
The orders module reached 88.66% lines, 76.50% branches, 89.84% functions, and
83.89% statements. The submission service reached 92.54% lines and 86.27%
branches. The submission repository reached 95.45% lines and 88.88% branches.
The receipt module reached 94.44% lines and 80.95% branches. This measurement
uses integration tests and is independent of the unchanged shared-code gate.

## Related artifacts

- [Proposal](../../openspec/changes/f07-order-submission/proposal.md)
- [Specification](../../openspec/changes/f07-order-submission/specs/order-submission/spec.md)
- [Design](../../openspec/changes/f07-order-submission/design.md)
- [Tasks](../../openspec/changes/f07-order-submission/tasks.md)
- [RED evidence](../../openspec/changes/f07-order-submission/red-evidence.md)
- [GREEN evidence](../../openspec/changes/f07-order-submission/green-evidence.md)
- [ADR 0011, Proposed](../adr/0011-persist-erp-submission-identity.md)

## Usage

Use the authenticated submit route. Follow the latest price review when
presented. The replay window is an optional operational limit. A price change
found on Try again asks for review and then replays the original identity.

## Implementation notes

The proposed ADR records a cross-system idempotency invariant. Release review
still needs to confirm retention for automatic and later retries,
reconciliation of interrupted sends, and handling of definitive refusal with
a second editable draft.
The stuck paths and a proposed reconciliation by `referenciaPortal` are
recorded for triage in
[order-submission-reconciliation](../tasks/order-submission-reconciliation.md).
