---
change_id: order-cancellation
date: 2026-12-10
status: in-progress
owners: [thiagoac07]
tags: [f08, rn-12, us-006, us-009, orders]
related_adrs: []
openspec_change: openspec/changes/order-cancellation/
---

# Seller cancels a draft or credit-blocked order (Cancelled status)

## Objective

DistriLux said on 2026-12-02 that a credit-blocked order does not expire and the
seller cancels it whenever they want; RN-12 had no Cancelled status. Following
the PM decision of 2026-12-08, the seller or the manager can now cancel an
order that has not left yet, recorded as final.

## Change made

- Migration `20261210130000_order_cancelled_status`: `ALTER TYPE "OrderStatus"
ADD VALUE 'CANCELLED'`.
- `OrderDraftService.cancel` locks the order (`editOrder`), checks access with
  `canEditOrder` and `canAccessCustomer` (`order-access.ts`), answers 404 to a
  seller who did not create the order, accepts only `DRAFT` and
  `CREDIT_BLOCKED`, and records the status with the reason as history note
  through the locked snapshot's new `cancel`.
- `POST /orders/:id/cancel` (seller and manager) with `cancelOrderBodySchema`
  (optional reason, at most 500 characters after trimming; empty becomes
  null); `CANCELLED` in `TRACKED_ORDER_STATUSES`; regenerated `openapi.json`.
- No new rule for the builder, the PDF confirmation, item edits, or the send:
  `findEditableDraft` already selects only `DRAFT` and `CREDIT_BLOCKED`, and the
  edits and the send already refuse other statuses.

## Resulting behavior

- The order's seller or the manager cancels a draft or credit-blocked order,
  with or without a reason; the history records from, to, user, time, and the
  reason (RN-12).
- A reason longer than 500 characters gets 400; finance and admin get 403;
  another seller's order gets 404; an order sent to the ERP, awaiting finance,
  or already cancelled gets 409.
- A cancelled order is final: adding an item or sending it gets 409, and a new
  order for the same customer opens an empty draft.
- The listing filters by `status=CANCELLED`.

## Impact

- API: one new route; the `status` enums grow by `CANCELLED` (additive).
- Database: one additive enum migration; no applied migration changes.
  Rollback: revert the code; the enum value can stay unused.
- Security: who may cancel is enforced by the API (RN-08).
- Indicators: none change; revenue comes from issued receivables (RN-17).
- RN-12 gains the Cancelled status (PM decision of 2026-12-08), recorded in
  the backend rules of `AGENTS.md`; the PRD text
  lives outside the repositories and is updated by the team.

## Validations executed

- Red: `npx vitest run --config vitest.integration.config.ts src/app/order-cancellation.integration.test.ts`
  → `Tests 8 failed (8)`, each on a status assertion ("Route POST
  /orders/:id/cancel was not found"); typecheck and lint clean.
- Green and Refactor: same command → `Tests 8 passed (8)`.
- `pnpm format:check`: "All matched files use Prettier code style!".
- `pnpm verify`: `Test Files 56 passed (56)`, `Tests 1224 passed (1224)`;
  architecture `3 passed`; `spec:validate` `Totals: 31 passed, 0 failed (31
items)`; `openapi:check` and `skills:check` passed.
- `pnpm build`: passed.
- Order integration tests (cancellation, F08, F07, order repositories):
  `Test Files 5 passed (5)`, `Tests 89 passed (89)`.
- `pnpm test:container`: migration `20261210130000_order_cancelled_status`
  applied, "Production container smoke test passed." (the local API container
  on port 3001 was stopped during the run and restarted).
- Real browser with the web change, against this API and the development ERP
  data in a disposable database: see the web change document.
- `openspec validate order-cancellation --strict`: valid.

## Related artifacts

- Task: [order-cancellation.md](../tasks/order-cancellation.md)
- Proposal: [proposal.md](../../openspec/changes/order-cancellation/proposal.md)
- Specs: [order-cancellation](../../openspec/changes/order-cancellation/specs/order-cancellation/spec.md),
  [order-tracking](../../openspec/changes/order-cancellation/specs/order-tracking/spec.md)
- Design: [design.md](../../openspec/changes/order-cancellation/design.md)
- Tasks: [tasks.md](../../openspec/changes/order-cancellation/tasks.md)
- ADR: Not applicable. Cancelling is one more status with one route, local and
  reversible; ADR-0007 already requires discarding a draft through a status, so
  no trigger in `docs/adr/README.md` fires.

## Usage

`POST /orders/:id/cancel` with `{}` or `{ "reason": "…" }`, as the order's
seller or the manager.

## Implementation notes

- The branch was cut from `feat/f08-finance-approval` (#34, PR #38, merged
  into `develop` on 2026-12-10), which also edits `TRACKED_ORDER_STATUSES`; archive after `f09-order-tracking` and
  `f08-finance-approval`, whose `order-tracking` deltas this one extends.
- Communicate to DistriLux, in the group, that the Cancelled status entered
  RN-12.
