---
change_id: f17-manager-alerts
date: 2026-12-11
status: in-progress
owners: [edu74narut, thiagoac07]
tags: [f17, us-017, us-022, orders, alerts, manager]
related_adrs: []
openspec_change: openspec/changes/f17-manager-alerts/
---

# Manager alerts for orders awaiting finance

## Objective

F17 (US-017, Sprint 3 task #43) lets the commercial manager see, in the app, the orders that have waited for finance for more than one business day, next to the contract notices of task #39 (US-022, "ou no app").

## Change made

- `GET /alerts/awaiting-finance` in the orders module, mounted under `/alerts` with the shared authentication and `requireRole("MANAGER")` (RN-08).
- `finance-business-time.ts`: a pure function that adds up only the Monday-to-Friday time between two instants on the America/Recife wall clock. An order qualifies when that time is strictly above one day (86,400,000 ms); `businessDaysWaiting` is the number of completed business days.
- The repository reads the orders currently in `AWAITING_FINANCE` with customer, seller, total, and the latest `OrderStatusHistory` entry into `AWAITING_FINANCE` (RN-12). The latest-entry selection is shared with the finance queue.
- The response is validated with Zod (`financeAlertsSchema`) and the OpenAPI description is generated from the same schema.

## Resulting behavior

- A MANAGER receives `{ items: [{ orderId, customerName, sellerName, totalCents, forwardedAt, businessDaysWaiting }] }` for every portfolio.
- An order forwarded on a business day at H o'clock appears only after H o'clock of the next business day: forwarded on Friday at 15:00, it appears on Monday after 15:00 and never during the weekend.
- An order forwarded on Saturday or Sunday counts from Monday 00:00 and appears after Tuesday 00:00.
- An order forwarded again uses its latest entry into `AWAITING_FINANCE`, both for the wait and for `forwardedAt`.
- An order no longer awaiting finance, or without a recorded finance entry, is not listed; with none qualifying, `items` is empty.
- No session: 401. SELLER, FINANCE, and ADMIN: 403.

## Impact

- New additive endpoint; the finance queue (`/finance/...`, FINANCE only) and the contract notice API are unchanged.
- No migration, no ERP call, no AI call, and no new log content.
- Consumed by the mobile manager app (mobile PR for F17).
- Holidays are not considered: a holiday on a weekday counts as a business day (out of scope by the task).

## Validations executed

Run on 2026-12-11 on Windows, Node 26.13.1, Docker 29.9.2, after merging `origin/develop` (`74b4bd1`).

- `pnpm format:check`: `All matched files use Prettier code style!`.
- `pnpm verify`: exit 0; `Tests 1337 passed (1337)`; architecture `Tests 3 passed (3)`; `Totals: 36 passed, 0 failed (36 items)`.
- `pnpm test:coverage`: exit 0.
- `pnpm build`: exit 0.
- `pnpm test:integration`: `Tests 4 failed | 428 passed | 11 skipped (443)`. The 4 failures are all in `src/shared/database/order-model.integration.test.ts` (F05), which does not list the `Order` columns and the `CANCELLED` status added by F08 finance approval and F08 order cancellation; `origin/develop` fails the same tests. `pnpm exec vitest run --config vitest.integration.config.ts src/app/finance-approval.integration.test.ts`: `Tests 24 passed (24)`, including the 7 F17 tests.
- `pnpm exec openspec validate --all --strict` (inside `verify`): every item valid, including `change/f17-manager-alerts`.
- After a second merge of `origin/develop` (`e29f442`, F10 team orders, no conflict): `pnpm verify` exit 0, `Tests 1348 passed (1348)`, `Totals: 37 passed, 0 failed (37 items)`; `pnpm build` exit 0; the F17 integration file `Tests 24 passed (24)`.
- After a third merge (`c5041c8`, F18 name search across portfolios; only the `docs/changes/README.md` index conflicted): `pnpm verify` exit 0, `Tests 1355 passed (1355)`, `Totals: 38 passed, 0 failed (38 items)`; `pnpm build` exit 0; the F17 integration file `Tests 24 passed (24)`.
- TDD evidence from the original author is in `openspec/changes/f17-manager-alerts/red-evidence.md`, `green-evidence.md`, and `refactor-evidence.md` (business-time unit test: `Tests 11 passed (11)`).
- Real API on a local database with demo data: an order forwarded on 2026-12-08 at 10:00 was listed with `businessDaysWaiting: 2`; an order forwarded the same night was not listed; FINANCE and ADMIN received 403.

## Related artifacts

- [Proposal](../../openspec/changes/f17-manager-alerts/proposal.md)
- [Specification](../../openspec/changes/f17-manager-alerts/specs/finance-wait-alerts/spec.md)
- [Design](../../openspec/changes/f17-manager-alerts/design.md)
- [Tasks](../../openspec/changes/f17-manager-alerts/tasks.md)
- [Task document](../tasks/f17-manager-alerts.md)
- ADR: Not applicable. The change adds a read-only endpoint inside the existing orders module, reuses the existing history selection and role guard, and adds no migration or dependency. It does not change a durable system boundary or data contract beyond one additive response, introduces no dependency or infrastructure provider, establishes no new security, privacy, or compatibility invariant (it applies the existing RN-08 role rule), and resolves no recurring disagreement. The business-day rule is recorded in the specification and in this summary.

## Usage

Sign in as a MANAGER and call `GET /alerts/awaiting-finance` with the Bearer token. The mobile app calls it together with `GET /contract-notices`.

## Implementation notes

- The calculation runs on the Recife wall clock encoded as UTC, so a forwarding instant that is already Saturday in UTC but still Friday in Recife counts as Friday.
- Orders without a finance history entry are omitted rather than given a fallback timestamp (design decision).
