---
title: ADR-0008
status: proposed
date: 2026-11-30
owners: [Eduardo Feliciano]
tags: [F04, US-004, F11, US-011, RN-01, RN-08, RN-09, RN-13]
supersedes: null
superseded_by: null
---

# 0008: Share customer credit and portfolio rules

## Context

Customer consultation and future order flows need the same definition of
available credit and seller access. The ERP supplies integer cents, date-only
due dates, and receivable statuses. The portal stores the mapped due instant
and reads the latest locally synchronized records.

Since the history load (F11, US-011), the portal also stores receivables
loaded from the legacy spreadsheets (`source = SPREADSHEET`). The ERP has no
receivable issued before 2026-10-01, so the spreadsheets are the only record
of older receivables. On 2026-12-02 the product manager decided that credit
follows the ERP only: RN-01 defines available credit "according to the ERP",
and RN-09 makes the ERP win when the spreadsheets disagree with it.

## Decision

Keep credit calculation and portfolio policy in HTTP-independent shared
functions. Credit subtracts stored OPEN and OVERDUE subtotals once, excludes
PAID, and preserves negative balances. API amounts remain integer BRL cents.
The ERP mapper interprets date-only due dates at Recife midnight. Overdue
days compare civil dates in `America/Recife`, using an injected evaluation
instant, and are floored at zero. Status membership follows the stored record.

Only receivables whose source is the ERP count for credit. Receivables loaded
from the legacy spreadsheets never count: not in the available credit, the open
and overdue amounts, the overdue list, the order's available limit and excess,
or the order credit check. One shared filter, `creditReceivableFilter` in
`src/shared/customer-credit.ts`, defines the receivables that count, and every
query that feeds the credit calculation uses it.

The authenticated session supplies the principal. A seller needs a nonblank
seller code and can access only the exact matching portfolio. Managers and
finance have global access. Customer listing scopes seller reads in PostgreSQL,
and detail checks access before reading titles. Both reads use a repeatable
read snapshot, with a batched unpaid-title query when needed.

## Consequences

### Positive

- Consumers reuse the same cent arithmetic, overdue date handling, and portfolio policy.
- Scoped, batched queries protect portfolio data and bound database round trips.
- Customer records, orders, and the credit check always show the same available credit, because they read the same receivables.

### Negative

- The stored status can lag the civil calendar until the ERP synchronizes.
- The detail contract distinguishes an existing unauthorized customer from a missing one.
- Available credit rises for customers whose only unpaid receivables came from the spreadsheets. Real debt from before 2026-10-01, if any, must be registered in the ERP to count.

## Alternatives considered

### Calculate credit per endpoint or client

Separate calculations could diverge on paid titles, civil dates, and negative
balances. Client checks cannot enforce server-side portfolio access.

### Derive payment status from the calendar

Calendar-derived status could disagree with the authoritative synchronized
classification and alter the published subtotals.

### Count unpaid spreadsheet receivables

Counting them would keep older debt in the credit, but it contradicts RN-01 and
RN-09 and the product manager's decision of 2026-12-02. The portal only reads
the spreadsheets once, at the history load, so their payment status would never
be updated.

### Filter inside the credit calculation

Adding the source to the calculation input would make the rule testable without
a database, but every query would read spreadsheet rows only to drop them. The
filter lives in the queries, and integration tests cover each query with
receivables of both sources.

## References

- [OpenSpec design](../../openspec/changes/f04-customer-credit-api/design.md)
- [F04 change summary](../changes/f04-customer-credit-api.md)
- [ERP field mapping](0004-english-names-with-erp-mapping.md)
- [Session authentication](0005-session-authentication.md)
- [F11 legacy orders design, D6 and D7](../../openspec/changes/f11-legacy-orders/design.md)
- [History load module](0010-history-load-module.md)
