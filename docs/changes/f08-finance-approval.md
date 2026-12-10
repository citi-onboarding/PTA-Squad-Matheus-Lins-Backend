---
change_id: f08-finance-approval
date: 2026-12-10
status: in-progress
owners: [thiagoac07]
tags: [f08, us-008, rn-03, rn-07, rn-12, orders, finance]
related_adrs: [ADR-0020]
openspec_change: openspec/changes/f08-finance-approval/
---

# Finance approval of credit-blocked orders

## Objective

A credit-blocked order had no way out: `AWAITING_FINANCE`, `APPROVED`, and
`REJECTED` existed in `OrderStatus` but no route reached them. F08 (US-008) lets
the seller or manager forward the order to finance with a justification, and
finance approve it (sent to the ERP) or refuse it.

## Change made

- `POST /orders/:id/forward-to-finance`, `GET /finance/queue`,
  `POST /orders/:id/finance-approval`, and `POST /orders/:id/finance-refusal`,
  with Zod contracts in `order-finance.schemas.ts` and the regenerated
  `openapi.json`.
- Approval is a mode of `OrderSubmissionService` (`approve`): finance only,
  `AWAITING_FINANCE` only, skipping only the credit-limit rule; approval and
  acquisition commit together (ADR-0020). The replay of a failed approved send
  is not blocked by credit.
- `OrderFinanceService` and `PrismaOrderFinanceRepository` for forward, refusal,
  and the queue; the queue computes the available limit with
  `calculateCustomerCredit` (ADR-0008).
- The submission repository records each step's real "from" when several
  transitions run in one transaction.
- `TRACKED_ORDER_STATUSES` includes the three finance statuses; the order detail
  adds `forwardJustification` and `refusalReason`.
- Migration `20261210120000_order_finance_approval`: four nullable columns on
  `Order` and a foreign key to `User` (additive).

## Resulting behavior

- The order's seller or the manager forwards a `CREDIT_BLOCKED` order with a
  1–500 character justification; it becomes `AWAITING_FINANCE` and the history
  keeps the justification. Another seller gets 404; finance and admin get 403;
  any other status gets 409.
- Finance reads the queue: customer, seller, total, available limit, excess,
  justification, and forward time. Other roles get 403.
- Finance approves: the order goes `APPROVED` → `SUBMITTING` → `SENT_TO_ERP`
  with the ERP number; two approvals create one ERP order and the second gets 409. An inactive customer gets 422 and a changed price gets the price review;
  in both the order stays `AWAITING_FINANCE`.
- A seller's retry of a failed approved send is not blocked by credit.
- Finance refuses with a 1–500 character reason: `REJECTED`, final; the seller
  sees the reason in the detail.
- The listing filters by the three finance statuses; orders awaiting finance,
  approved, or rejected refuse item changes (409).
- A blocked order that is not forwarded stays `CREDIT_BLOCKED`, with no
  deadline.

## Impact

- API: four new routes; `OrderDetail` gains two nullable fields; the listing
  `status` enum grows. Existing clients keep working.
- Database: one additive migration; no applied migration changes.
- Security: approval and refusal are finance-only in the API (RN-08); notes are
  stored, never logged.
- Screens: none (task #35).

## Validations executed

- Red: `npx vitest run --config vitest.integration.config.ts src/app/finance-approval.integration.test.ts`
  → `Tests 16 failed (16)`, each on a status assertion ("Route POST
  /orders/:id/forward-to-finance was not found", "Route GET /finance/queue was
  not found"); `pnpm typecheck` clean.
- Green and Refactor: same command → `Tests 16 passed (16)`.
- `pnpm format:check`: "All matched files use Prettier code style!".
- `pnpm verify`: typecheck and lint clean; `Test Files 56 passed (56)`,
  `Tests 1224 passed (1224)`; architecture `3 passed`; `spec:validate`
  `Totals: 30 passed, 0 failed (30 items)`; `openapi:check` and `skills:check`
  passed.
- `pnpm build`: passed.
- Order integration tests (F08, F07, F06 credit check, F09 and order
  repositories): `Test Files 5 passed (5)`, `Tests 101 passed (101)`. The other
  integration files do not touch `Order` and were not run locally.
- `pnpm test:container`: all 15 migrations applied, "Production container smoke
  test passed." (the local API container on port 3001 was stopped during the
  run and restarted).
- `openspec validate f08-finance-approval --strict`: valid.
- Two existing tests changed with the specification: the F09 route test no
  longer expects 400 for `status=AWAITING_FINANCE`, and the order repository
  test expects the two new detail fields.

## Related artifacts

- Task: [finance-approval.md](../tasks/finance-approval.md)
- Proposal: [proposal.md](../../openspec/changes/f08-finance-approval/proposal.md)
- Specs: [finance-approval](../../openspec/changes/f08-finance-approval/specs/finance-approval/spec.md),
  [order-tracking](../../openspec/changes/f08-finance-approval/specs/order-tracking/spec.md)
- Design: [design.md](../../openspec/changes/f08-finance-approval/design.md)
- Tasks: [tasks.md](../../openspec/changes/f08-finance-approval/tasks.md)
- ADR: [0020](../adr/0020-finance-approval-skips-only-the-credit-limit.md)

## Usage

1. As the seller, forward a credit-blocked order:
   `POST /orders/:id/forward-to-finance` with `{ "justification": "…" }`.
2. As finance, `GET /finance/queue`, then
   `POST /orders/:id/finance-approval` (with `{ "confirmPrices": true,
"priceReviewId": "…" }` after a price review) or
   `POST /orders/:id/finance-refusal` with `{ "reason": "…" }`.

## Implementation notes

- Archive after `f09-order-tracking`: the `order-tracking` delta modifies its
  listing filter requirement.
- ADR numbers 0018 and 0019 are taken by open PRs (#31, #32, #36), so this
  change uses 0020.
- Out of scope: screens (#35), expiry, maximum approval amount, seller
  cancellation (PM decision), notifications.
