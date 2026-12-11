## Context

`OrderTrackingService.listOrders` builds an `OrderListQuery` with `createdBy`
and, for a seller, `portfolio` (from `customerPortfolio`, ADR-0008); the
repository turns it into `OR: [created by, portfolio]` plus filters. The route
admits SELLER and MANAGER. `canReadOrder` already lets MANAGER and FINANCE read
any order; `canActOnOrder` gives finance `canEdit` false.

## Goals / Non-Goals

**Goals:** every order for the manager and finance, a seller filter, a sellers
list; the seller's scope and the portfolio rule unchanged.

**Non-Goals:** administrator access, actions from the list, export.

## Decisions

### D1. The query is either every order or the visible scope

`OrderListQuery` is `{ all: true }` (manager, finance) or today's visible scope
`{ createdBy, portfolio }` (seller), plus the filters. The service picks it
from the role; the repository adds the `OR` only for the visible scope, so the
portfolio rule (ADR-0008) stays where it is. Rejected: a magic
`createdBy = null` (hides intent); a second repository method (duplicated
filters).

### D2. `sellerUserId` filters by creator, ignored for sellers

The schema validates it as a positive integer (`z.coerce`); the service drops
it for a seller before calling the repository, so a seller cannot narrow into
another seller's orders beyond their scope anyway.

### D3. Sellers list from distinct creators

`GET /orders/sellers` (declared before `/:id`) reads distinct `sellerUserId`
of `Order` with the user's name, sorted by name; it includes the manager when
she created orders, since the filter is "who created".

## Risks / Trade-offs

- [Large listings] → same unpaginated listing as F09; the team has about a
  dozen users.
