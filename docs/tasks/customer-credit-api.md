---
title: Calculate available credit and expose customer search and detail
date: 2026-11-30
owners: [Eduardo Feliciano]
tags: [F04, US-004, RN-01, RN-08, RN-13, customers, credit]
related_specs:
  - openspec/changes/base-data-model/specs/erp-data-synchronization/spec.md
  - openspec/changes/erp-sync-persist/specs/erp-data-synchronization/spec.md
  - openspec/changes/f01-auth-api/specs/user-authentication/spec.md
  - openspec/changes/f05-order-model/specs/product-catalog/spec.md
related_adrs: [ADR-0002, ADR-0004, ADR-0005, ADR-0008]
---

# Calculate available credit and expose customer search and detail

## Objective

Let sellers find customers in their portfolios and see how much each customer
can still buy on credit. Give managers and finance users the same view across
all portfolios. F04 (US-004), sprint 2, 3 story points.

## Scope

### Included

- Available credit and overdue receivable details calculated from locally stored data.
- Portfolio-aware customer search and detail, including all customer statuses.
- Unit, HTTP, and PostgreSQL integration coverage, plus the generated API contract.

### Out of scope / Non-goals

- Customer or receivable writes, live ERP calls, and manual refresh (US-003).
- Pagination, churn, client-side currency presentation, and order eligibility or approval flows.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Search items contain `code`, `legalName`, `cnpj`, `city`, `state`, `sellerCode`, `status`, and integer `availableLimitCents`. Detail adds `segment`, `registeredAt`, `creditLimitCents`, `openAmountCents`, `overdueAmountCents`, and `overdueReceivables` with `number`, `installment`, `amountCents`, `dueAt`, and `daysOverdue`. |
| Uniqueness | Detail identifies a customer by exact ERP code. Receivables use the existing unique number and retain their installment.                                                                                                                                                                                                            |
| Listing    | Optional `q` matches a literal substring of legal name, code, or CNPJ. Matching ignores letter case and accents, and accepts punctuated or unpunctuated CNPJ. Order by legal name, then code. Omitted `q` lists the entire authorized portfolio.                                                                                    |
| Update     | Not applicable.                                                                                                                                                                                                                                                                                                                     |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                     |
| Errors     | `400` for invalid input including supplied blank `q`, `401` for no valid session, `403` for disallowed roles or a detail outside the seller's portfolio, and `404` for a missing code requested by an authorized principal.                                                                                                         |

RN-01 and the PRD glossary distinguish open and overdue amounts. Use the
stored ERP-derived statuses as separate buckets. Subtract both sums once,
ignore paid receivables, and retain negative available credit. Count elapsed
civil dates in `America/Recife`. API money stays in integer cents and the portal
displays Brazilian reais (RN-13). RN-08 uses session role and seller code only.

## Acceptance criteria

The checklist tracks automated evidence. Human review and manual execution remain pending. See the [validation evidence and manual test procedure](../changes/f04-customer-credit-api.md).

- [x] Given 1000000 cents of credit and 750000 cents in open and overdue titles, when credit is calculated, then 250000 cents remain.
- [x] Given a paid title, when credit is calculated, then it changes neither subtotal nor the available limit.
- [x] Given a seller and customers in multiple portfolios, when searching by name, code, or either CNPJ format, then only matching customers in that seller's portfolio are returned.
- [x] Given a manager or finance user, when searching, then matches from every portfolio are returned.
- [x] Given a seller and an existing customer in another portfolio, when requesting the detail, then the API returns `403`.
- [x] Given a receivable overdue by ten Recife civil days, when requesting detail, then its `daysOverdue` is `10`.
- [x] Given an authorized session, when `q` is absent, blank, or valid with no match, then the API returns the ordered portfolio, `400`, or an empty list respectively.
- [x] Given an invalid session, a disallowed role, or a missing customer queried by an authorized principal, when calling the applicable endpoint, then the API returns `401`, `403`, or `404` respectively.
- [x] Given representative customer and receivable volumes, when representative authenticated searches are measured, then p95 is below two seconds.

## Technical constraints

- Reuse Prisma, bearer sessions, Zod, and the generated OpenAPI workflow.
- Read customer and receivable data locally without writes or N+1 queries. Existing session renewal is part of authentication.
- Preserve module isolation and avoid new dependencies or migrations unless evidence shows a need.
- Cover credit with unit tests, the HTTP contract with Supertest, and persistence behavior with PostgreSQL integration tests.

## Context and references

- PRD, DistriLux Portal de Pedidos, US-004, RN-01, RN-08, RN-13, search performance requirement, and section 14 glossary.
- DocuData feature F04, Customer Search and Consultation.
- Delivery branch `feat/customerCredit`, baseline `5f40b3e`.
- [Prisma schema](../../prisma/schema.prisma)
- [ERP mapping](../../src/modules/erp-sync/erp-sync.mappers.ts)
- [Product catalog contract](../../openspec/changes/f05-order-model/specs/product-catalog/spec.md)

## Pending decisions

None.
