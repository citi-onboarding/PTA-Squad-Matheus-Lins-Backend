## Why

The customer record shows an available limit calculated from data synchronized
at most one hour ago (US-002). Before closing a large order the seller needs the
limit confirmed against the ERP at that moment, and needs to know how old the
data is when the ERP cannot answer (F03, US-003, RN-01, RN-15). The ERP refresh
of one customer already exists for the credit guard (F06); this change exposes
it to the people who consult customers.

## What Changes

- New `POST /customers/:code/refresh`: re-reads the customer record and its
  receivables from the ERP, stores them, and answers 200 with the recalculated
  customer detail.
- New `lastUpdatedAt` on the customer detail of `GET /customers/:code` and of the
  refresh: when the data shown was last confirmed with the ERP. Additive; no
  existing field changes.
- New 503 Problem Details with `lastUpdatedAt` when the ERP does not answer or
  its usage limit is reached (RN-15).
- The refresh follows the customer portfolio rule (RN-08): 403 and 404 are
  answered before the ERP is called.

### In scope

- The route, the `lastUpdatedAt` field, and their OpenAPI contract.
- Wiring the existing single-customer refresh into the customers routes.

### Out of scope

- Refreshing products, other customers, or a whole portfolio.
- Automatic refresh, timers, or any change to the hourly synchronization.
- A new ERP client, retry policy, or route-specific rate limit.
- The web "Atualizar" button (separate change in the web repository).
- Using the refresh in order submission (F07).

## Capabilities

### New Capabilities

- `customer-refresh`: on-demand ERP refresh of one customer and the time the
  customer data was last confirmed with the ERP.

### Modified Capabilities

None. The customer consultation capability is still an active change
(`f04-customer-credit-api`) with no main spec; the new `lastUpdatedAt` field is
specified in `customer-refresh` and adds to that contract without changing it.

## Impact

- **Business:** sellers, managers, and finance confirm the limit with ERP data
  before an order and see the data time when the ERP is down.
- **API:** one new route and one new response field on `GET /customers/:code`;
  `openapi.json` regenerated. Existing clients ignore the new field.
- **Database:** no migration. The refresh writes the customer and receivables
  with the existing F06 rule (never over newer stored ERP data) and records its
  confirmation as a sync run of that customer.
- **Security:** same session and portfolio rules as the customer detail; the ERP
  key stays in the API (RN-14); a seller cannot spend ERP calls on another
  portfolio's customer.
- **ERP usage:** one refresh costs two ERP calls (customer and receivables),
  within the global API rate limit; the usage limit answer becomes 503.
- **Observability:** customer request logs keep omitting codes and data.
- **Documentation:** task doc, change doc, and OpenAPI.
