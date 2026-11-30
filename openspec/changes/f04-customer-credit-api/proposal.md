## Why

Sellers need to find customers in their portfolios and see their available
credit before building an order. F04 (US-004) also gives managers and finance
the same view across all portfolios.

## What Changes

- Add authenticated `GET /customers` and `GET /customers/:code` for search and
  detail, with portfolio access based on the authenticated user (RN-08).
- Calculate available credit and overdue receivable details from stored
  customer and receivable data (RN-01). Return integer cents for clients to
  display as Brazilian reais (RN-13).
- Cover calculation, access, the HTTP contract, PostgreSQL reads, and the
  search target of p95 below two seconds.
- Out of scope are pagination, churn, live ERP reads or refresh, writes to
  customer or receivable data, and order eligibility or approval.

### PR #11 review corrections

- Restore portal request correlation for customer lookups while retaining
  sanitized logs and safe Problem Details.
- Make the customer data dependency replaceable at app composition for HTTP
  tests. Preserve the default PostgreSQL implementation and its integration tests.

## Capabilities

### New Capabilities

- `customer-credit` provides the reusable credit calculation and overdue
  breakdown.
- `customer-consultation` provides portfolio-scoped search and customer detail.

### Modified Capabilities

## Impact

- **Business** Sellers see their own portfolio and the credit already committed
  by unpaid receivables. Managers and finance see all portfolios.
- **API** Two additive endpoints with Zod validation and generated OpenAPI.
- **Database** Reuse the synced records and existing indexes. No schema change,
  migration, or additional dependency is planned.
- **Security** Reuse bearer-session authentication and enforce role and portfolio
  access before returning customer data.
- **Observability** Keep request correlation and status while omitting customer
  codes, raw search terms, and customer fields from request logs.
- **Documentation** See the [task record](../../../docs/tasks/customer-credit-api.md).
