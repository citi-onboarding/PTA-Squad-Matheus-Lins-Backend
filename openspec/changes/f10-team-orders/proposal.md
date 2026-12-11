## Why

F10 / US-010 (task #36; PRD §4.2, RN-08). The manager cannot follow the team:
`GET /orders` returns to her only the orders she created, and refuses finance,
which §4.2 lets "see all customers and orders". F09 left US-010 out of scope.

## What Changes

- `GET /orders` returns every order to the manager and finance, with a new
  `sellerUserId` filter (who created the order) combinable with `q`,
  `customerCode`, and `status`; sellers keep today's scope and their
  `sellerUserId` is ignored.
- `GET /orders/sellers` lists the sellers that have orders (id and name), for
  the manager and finance, to build the filter.
- Finance reads an order's detail (with `canEdit` false) and history, as
  `order-access.ts` already allows.

Out of scope: the administrator listing orders; acting on another seller's
order from the list; exporting; the screen (paired web change).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `order-tracking`: the listing scope gives every order to the manager and
  finance; new requirements for the seller filter and the sellers list
  (capability introduced by `f09-order-tracking`; archive after it).

## Impact

- Business: the manager follows the team, finance sees every order (US-010,
  §4.2).
- Security: who sees what stays enforced by the API (RN-08); the administrator
  keeps 403; finance stays read-only.
- API: `GET /orders` accepts FINANCE and `sellerUserId`; new
  `GET /orders/sellers`; `openapi.json` regenerated.
- Data: none (reads only). Observability: none. Documentation:
  `docs/changes/f10-team-orders.md`.
