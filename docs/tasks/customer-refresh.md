---
title: Refresh a customer from the ERP on demand
date: 2026-12-02
owners: [thiagoac07]
tags: [F03, US-003, RN-01, RN-08, RN-15, customers, credit, erp]
related_specs:
  - openspec/changes/f03-customer-refresh/specs/customer-refresh/spec.md
  - openspec/changes/f04-customer-credit-api/specs/customer-consultation/spec.md
  - openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md
  - openspec/changes/f06-credit-guard/specs/order-credit-check/spec.md
related_adrs: [ADR-0003, ADR-0005, ADR-0006, ADR-0008, ADR-0009]
---

# Refresh a customer from the ERP on demand

## Objective

The seller checks the customer's available limit against the ERP at that moment,
before closing an order, without waiting for the hourly synchronization (US-002).
The API re-reads one customer and its receivables from the ERP, stores them, and
returns the recalculated record. When the ERP does not answer, the seller learns
how old the data on screen is. F03 (US-003, Should), sprint 2.

## Scope

### Included

- `POST /customers/:code/refresh`, which reuses `refreshCustomerFromErp` from the
  credit guard task (F06) to read the customer record and receivables from the
  ERP, store them, and return the same customer detail as `GET /customers/:code`,
  recalculated.
- A `lastUpdatedAt` field on the customer detail of `GET /customers/:code` and of
  the refresh, telling when the data shown was last confirmed with the ERP.
- A 503 Problem Details with `lastUpdatedAt`, read after the failure, when the ERP does not answer,
  including when the ERP usage limit is reached.
- The web part (the "Atualizar" button on the customer record) is a separate
  change in the web repository.

### Out of scope / Non-goals

- Refreshing products, other customers, or the whole portfolio.
- Automatic refresh on screen or on a timer.
- Any change to the hourly synchronization, its schedule, or its runs.
- A new ERP HTTP client, a new retry policy, or a new rate limit for the route.
- Refreshing from the order submission flow (that is F07).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Request: path `code` (exact ERP customer code, not blank); no body. Response 200: the `CustomerDetail` of `GET /customers/:code` plus `lastUpdatedAt` (UTC ISO 8601 date-time). The same `lastUpdatedAt` is added to `GET /customers/:code`.                                                                                                                                                                                                                                                                                                                     |
| Uniqueness | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Listing    | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Update     | The refresh replaces the stored customer and its receivables with the ERP data, never over newer stored ERP data (F06 rule). `lastUpdatedAt` is when the customer and its receivables were last confirmed with the ERP: the latest of the last refresh that stored this customer and the earlier of the last clean customer and receivable synchronizations (successful, no rejected record). A customer-only write does not advance it; before any confirmation it is the time the customer was last stored. After a successful refresh it is the refresh time. |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Errors     | 401 without a valid session; 403 for ADMIN, a seller without a seller code, or a customer of another portfolio (portfolio rule, RN-08), before calling the ERP; 404 when the customer is not stored or the ERP does not have it; 503 Problem Details with `lastUpdatedAt` when the ERP does not answer or its usage limit is reached (RN-15); 400 for a blank code.                                                                                                                                                                                              |

## Acceptance criteria

- [ ] Given a seller with a customer of their portfolio, when they request the
      refresh, then the API reads the customer record and receivables from the
      ERP, stores them, and answers 200 with the recalculated available limit and
      `lastUpdatedAt` equal to the refresh time.
- [ ] Given a customer whose ERP debt grew since the last sync, when the refresh
      runs, then the available limit in the answer and in the next
      `GET /customers/:code` reflects the new debt (RN-01).
- [ ] Given a stored customer, when `GET /customers/:code` is called, then the
      answer carries `lastUpdatedAt`.
- [ ] Given the ERP does not answer, when the refresh is requested, then the API
      answers 503 Problem Details with `lastUpdatedAt` of the stored data and the
      stored data does not change.
- [ ] Given the ERP usage limit is reached, when the refresh is requested, then
      the API answers the same 503 as when the ERP does not answer (RN-15).
- [ ] Given a seller and a customer of another portfolio, when the refresh is
      requested, then the API answers 403 and the ERP is not called.
- [ ] Given an unknown customer code, when the refresh is requested, then the API
      answers 404 and the ERP is not called.
- [ ] Given a stored customer that the ERP no longer has, when the refresh is
      requested, then the API answers 404.
- [ ] Given no valid session, when the refresh is requested, then the API answers 401.

## Technical constraints

- No new HTTP client: reuse `refreshCustomerFromErp` (`createCustomerRefresher`,
  F06) and the existing ERP client.
- The customers module must not import the erp-sync module: the refresh reaches
  it by injection from `src/app`, as `src/app/order-credit-check.ts` does.
- Route in the customers router registered in `src/app/create-app.ts`, behind
  `requireAuth` and `requireRole` (`src/shared/http`); errors as Problem Details;
  Zod schemas generate `openapi.json` (`pnpm openapi:check` in `verify`).
- Keep the customer log rules: no customer code, data, or token in logs.
- No migration and no new dependency.

## Context and references

- PRD: US-003, RN-01, RN-08, RN-15.
- Customer consultation and credit: change `f04-customer-credit-api`.
- Customer refresh and newer-data rule: change `f06-credit-guard`,
  `src/modules/erp-sync/erp-sync.refresh.ts`.
- Synchronization status: `src/modules/erp-sync/erp-sync.status.ts` (ADR 0006).
- ERP credentials: ADR 0003. Session: ADR 0005. Credit rule: ADR 0008. Newer ERP
  data wins: ADR 0009.

## Pending decisions

None. Resolved by the task owner on 2026-12-02:

- [x] **Which time `lastUpdatedAt` reports.** The latest of the customer's own
      stored time and the last time both the customer and receivable
      synchronizations succeeded, so it matches the synchronization time in the
      portal header. Rejected: the customer's stored time alone, which can be
      days old for an unchanged customer.
- [x] **When the record shows the data time.** Always: `GET /customers/:code`
      also returns `lastUpdatedAt` (additive field), and the record shows it
      before and after a refresh. Rejected: only after a refresh.
