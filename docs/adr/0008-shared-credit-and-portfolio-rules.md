---
title: ADR-0008
status: proposed
date: 2026-11-30
owners: [Eduardo Feliciano]
tags: [F04, US-004, RN-01, RN-08, RN-13]
supersedes: null
superseded_by: null
---

# 0008: Share customer credit and portfolio rules

## Context

Customer consultation and future order flows need the same definition of
available credit and seller access. The ERP supplies integer cents, date-only
due dates, and receivable statuses. The portal stores the mapped due instant
and reads the latest locally synchronized records.

## Decision

Keep credit calculation and portfolio policy in HTTP-independent shared
functions. Credit subtracts stored OPEN and OVERDUE subtotals once, excludes
PAID, and preserves negative balances. API amounts remain integer BRL cents.
The ERP mapper interprets date-only due dates at Recife midnight. Overdue
days compare civil dates in `America/Recife`, using an injected evaluation
instant, and are floored at zero. Status membership follows the stored record.

The authenticated session supplies the principal. A seller needs a nonblank
seller code and can access only the exact matching portfolio. Managers and
finance have global access. Customer listing scopes seller reads in PostgreSQL,
and detail checks access before reading titles. Both reads use a repeatable
read snapshot, with a batched unpaid-title query when needed.

## Consequences

### Positive

- Consumers reuse the same cent arithmetic, overdue date handling, and portfolio policy.
- Scoped, batched queries protect portfolio data and bound database round trips.

### Negative

- The stored status can lag the civil calendar until the ERP synchronizes.
- The detail contract distinguishes an existing unauthorized customer from a missing one.

## Alternatives considered

### Calculate credit per endpoint or client

Separate calculations could diverge on paid titles, civil dates, and negative
balances. Client checks cannot enforce server-side portfolio access.

### Derive payment status from the calendar

Calendar-derived status could disagree with the authoritative synchronized
classification and alter the published subtotals.

## References

- [OpenSpec design](../../openspec/changes/f04-customer-credit-api/design.md)
- [F04 change summary](../changes/f04-customer-credit-api.md)
- [ERP field mapping](0004-english-names-with-erp-mapping.md)
- [Session authentication](0005-session-authentication.md)
