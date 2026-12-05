---
change_id: f09-order-tracking
date: 2026-12-03
status: in-progress
owners: [thiagoac07]
tags: [F09, US-009, EP-04, RN-08, RN-12, orders]
related_adrs: []
openspec_change: openspec/changes/f09-order-tracking/
---

# Order tracking API: list, widened detail, and history

## Objective

Let a seller answer a customer about an order without calling anyone (F09,
US-009). The API could create and edit an order (F05, F07) but offered no way to
list orders, read one created by someone else in the seller's portfolio, or see
its status history.

## Change made

- `GET /orders?q=&status=&customerCode=` lists the user's visible orders, newest
  first (`createdAt DESC, id DESC`):
  - a seller gets the orders they created plus every order of their portfolio's
    customers, as one PostgreSQL condition, never a post-filter;
  - a manager gets the orders she created (US-010 is out of scope);
  - finance and admin get 403 from `requireRole("SELLER", "MANAGER")`.
- `GET /orders/:id` widens the read rule (RN-08, "seeing is not editing"): a
  seller also reads an order of a customer in their portfolio. The answer gains
  `customerName`, `source`, `erpOrderNumber`, `createdAt`, `createdBy`, and
  `canEdit`.
- `canEdit` is `canEditOrder && canAccessCustomer`, the same pair item edits
  (F05) and submission (F07) check, so the portal never computes it. It speaks
  for the role, creator, and portfolio only; the status rules (only DRAFT or
  CREDIT_BLOCKED change) still apply, as its OpenAPI description says.
- `GET /orders/:id/history` returns every status change oldest first (`at`, then
  `id`), with from, to, time, user (null for the system), and note (RN-12).
- The new code stays in `src/modules/orders/`, in four files:
  `order-tracking.rules.ts` (the five statuses the portal filters by),
  `order-tracking.service.ts`, `order-tracking.repository.ts`, and
  `order-tracking.schemas.ts`. It reuses `order-access.ts` and the shared
  portfolio rule of ADR 0008.
- `q` matches the customer's legal name or code with case-insensitive
  `contains` (`ILIKE`).
- Every response is validated with Zod before it is sent, and `openapi.json` is
  regenerated from the same schemas.

## Resulting behavior

- A seller lists their own orders and their portfolio's orders, including those
  a manager created for their customers; a manager lists the orders she created.
- `q`, `status`, and `customerCode` narrow the list; an invalid status, or a `q`
  that is empty or longer than 100 characters after trimming, answers 400.
- Finance and admin listing answers 403; a missing or expired session answers
  401; no visible order answers `{ "items": [] }`.
- A seller reads the detail and history of a portfolio order created by someone
  else, with `canEdit: false`; editing it is still refused.
- A seller who did not create the order and whose portfolio does not hold its
  customer gets 403 on detail and history; an unknown order gets 404.
- History entries keep their write order when they share a timestamp.

## Impact

- API: two new routes and additive fields on every order detail answer (create,
  item change, read). Existing clients keep working; the portal F09 change uses
  the new contract.
- Authorization: the order read rule now follows the customer's portfolio, as
  RN-08 and ADR 0008 already state for customers. Editing and submission rules
  are unchanged.
- Database: no migration; the queries use existing columns and relations.
- Risk: no pagination; the list grows with the seller's orders (see
  Implementation notes).

## Validations executed

- `pnpm test` (Refactor and Consolidation): `Test Files 34 passed (34)`,
  `Tests 532 passed (532)`.
- `pnpm test:integration` (Testcontainers PostgreSQL): `Test Files 13 passed
(13)`, `Tests 188 passed (188)`. The F09 file
  `order-tracking.repository.integration.test.ts`: `Tests 8 passed (8)`. It was
  proven by four mutations of the repository: dropping
  `mode: "insensitive"` failed 1 test, reversing the id tie order failed 1,
  reversing the history order failed 1, and dropping the portfolio scope
  failed 3.
- `pnpm verify` (typecheck, lint, test, architecture, spec validation, OpenAPI,
  skills): architecture `Tests 3 passed (3)`, `openspec validate`
  `Totals: 14 passed, 0 failed (14 items)`, `openapi:check` and `skills:check`
  clean.
- `pnpm test:coverage`: `Tests 532 passed (532)`, all files 97.56 % statements,
  97.08 % branches, 98.33 % functions, 97.41 % lines.
- `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` with no errors.
- `prettier --check` on the changed files: `All matched files use Prettier code
style!`
- Red: the new unit and HTTP tests failed on assertions against stubs; ten
  tests that passed on their first run were proven by mutation.
- Browser check of the portal against this API in Docker
  (`docker compose up -d --build`): `GET /orders` 200, history 200, status filter
  returned only that status, `status=NOPE` answered 400.

## Related artifacts

- Proposal: `openspec/changes/f09-order-tracking/proposal.md`
- Specification: `openspec/changes/f09-order-tracking/specs/order-tracking/spec.md`
- Design: `openspec/changes/f09-order-tracking/design.md`
- Tasks: `openspec/changes/f09-order-tracking/tasks.md`
- Task: `docs/tasks/order-tracking.md`
- Portal counterpart: `f09-order-tracking` in `PTA-Squad-Matheus-Lins-web`
- ADR: Not applicable. The change adds read routes and additive fields inside
  the existing orders module and applies the portfolio rule ADR 0008 already
  records. It changes no durable boundary, adds no dependency or provider, sets
  no new security invariant, and settles no recurring disagreement.

## Usage

Authenticated requests with the session token (ADR 0005):

- `GET /orders?status=CREDIT_BLOCKED` — the user's credit-blocked orders.
- `GET /orders?customerCode=C0016` — that customer's visible orders.
- `GET /orders/42` — the detail with `canEdit`.
- `GET /orders/42/history` — the status changes, oldest first.

## Implementation notes

- No pagination: about 120 customers and week-scale volume; the `items` array
  leaves room for a cursor later.
- No accent folding: "Sao" does not find "São"; it would need the `unaccent`
  extension and a migration.
- A manager lists only the orders she created, a provisional decision of
  2026-12-03 while US-010 is out of scope; she still reads any order by id.
- The legacy spreadsheet orders (F11, PR #17) are stored as `LegacyOrderLine`
  rows, not `Order` rows, so they never appear in this listing.
