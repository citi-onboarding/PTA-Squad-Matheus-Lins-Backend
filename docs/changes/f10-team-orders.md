---
change_id: f10-team-orders
date: 2026-12-10
status: in-progress
owners: [thiagoac07]
tags: [f10, us-010, rn-08, orders]
related_adrs: []
openspec_change: openspec/changes/f10-team-orders/
---

# Manager and finance see the whole team's orders, filtered by seller

## Objective

Task #36 (F10, US-010; PRD §4.2): the manager follows the team and finance
sees every order. `GET /orders` returned to the manager only her own orders and
refused finance.

## Change made

- `OrderListQuery` is `{ all: true }` (manager, finance) or today's visible
  scope `{ createdBy, portfolio }` (seller), plus the filters, now including
  `sellerUserId`; the portfolio rule (ADR-0008) stays in the visible scope.
- `OrderTrackingService.listOrders` picks the scope by role and drops a
  seller's `sellerUserId`; `listSellers` returns the users who created orders,
  by name.
- `GET /orders` accepts FINANCE and `sellerUserId` (positive integer, 400
  otherwise); new `GET /orders/sellers` (manager, finance); `openapi.json`
  regenerated.

## Resulting behavior

- The manager and finance list every order, newest first, with the creator,
  filterable by seller, customer, status, and text, combined.
- A seller's listing is unchanged; a `sellerUserId` they send is ignored.
- `GET /orders/sellers` lists the creators by name to the manager and finance;
  sellers and the administrator get 403.
- Finance reads any order's detail (`canEdit` false) and history.
- The administrator gets 403 on `GET /orders`.

## Impact

- API: `GET /orders` accepts one more role and filter; one new route; shapes
  unchanged. Data, migrations, observability: none.
- Security: the scope is decided by the API from the role (RN-08); finance
  stays read-only.

## Validations executed

- Red: `npx vitest run src/app/order-tracking.test.ts` → `12 failed | 27
passed`; `npx vitest run --config vitest.integration.config.ts src/modules/orders/order-tracking.repository.integration.test.ts -t "Task #36"`
  → `3 failed` ("expected [] to deeply equal [4, 2, 1, 3]", `listSellers`
  missing); typecheck reported only the not-yet-existing `all` and
  `listSellers`.
- Green and Refactor: route tests `39 passed (39)`; repository integration
  `11 passed (11)`. The finance history test guards an access that
  `order-access.ts` already allowed. No structural refactor was needed.
- `pnpm format:check`: "All matched files use Prettier code style!".
- `pnpm verify`: `Test Files 57 passed (57)`, `Tests 1251 passed (1251)`;
  architecture `3 passed`; `spec:validate` `34 passed, 0 failed`;
  `openapi:check` and `skills:check` passed.
- `pnpm build`: passed.
- Order integration tests (orders module, F08, F07): `Test Files 4 passed (4)`,
  `Tests 84 passed (84)`.
- Real API on a disposable database with orders of three sellers: manager and
  finance listed all three; `/orders/sellers` listed the three by name; a
  seller listed only her order; admin `GET /orders` 403; seller
  `/orders/sellers` 403.
- `pnpm test:container`: not applicable (no migration).
- `openspec validate f10-team-orders --strict`: valid.

## Related artifacts

- Task: [team-orders.md](../tasks/team-orders.md)
- Proposal: [proposal.md](../../openspec/changes/f10-team-orders/proposal.md)
- Spec: [order-tracking](../../openspec/changes/f10-team-orders/specs/order-tracking/spec.md)
- Design: [design.md](../../openspec/changes/f10-team-orders/design.md)
- Tasks: [tasks.md](../../openspec/changes/f10-team-orders/tasks.md)
- ADR: Not applicable. A wider read scope for two roles and one filter inside
  order tracking; local and reversible; the portfolio rule is unchanged.

## Usage

As the manager or finance, `GET /orders?sellerUserId=…&status=…` and
`GET /orders/sellers`.

## Implementation notes

- Archive after `f09-order-tracking` (modifies its listing scope requirement).
