---
title: Churn risk storage and at-risk customers API (F27)
date: 2026-12-04
owners: [thiagoac07]
tags: [f27, us-004, us-026, us-027, churn, rn-08, rn-18, rn-20]
related_specs:
  [openspec/changes/f27-churn-risks/specs/churn-risk-follow-up/spec.md]
related_adrs: [ADR-0001, ADR-0008]
---

# Churn risk storage and at-risk customers API (F27)

## Objective

The churn model (#25) writes one risk result per customer to the portal
database (ADR 0001, RN-18, RN-20), but no table holds it and no route serves
it. Managers need a list of customers at risk and a way to see who was called
(US-027); the customer detail must show the risk band (US-004). This task
creates the storage that the model writes to and the API that reads it, plus
the contact log, so the dashboard (#26) and the manager app (#27) can be built
on local sample data while #25 trains the model.

## Scope

### Included

- `ChurnRisk` and `ChurnContact` models in a new migration.
- `GET /churn-risks?band=&sellerCode=&segment=`: the latest calculation of each
  active customer the user may see, with seller, band, probability, main
  reason, last purchase, revenue of the last 12 months, calculation date, and
  the last contact visible to the user.
- `POST /churn-risks/:customerCode/contacts`: record that a customer was
  contacted, with an optional note.
- `GET /customers/:code` adds `churnRisk { band, mainReason, calculatedAt }`
  or `null` (US-004).
- A local-only sample data script that refuses to run in production.

### Out of scope / Non-goals

- Training, scoring, or writing risk results (#25). No route writes risk.
- Dashboard and customer-detail screens (#26) and the manager app (#27).
- An automatic contact-deadline alert: on 2026-12-02 DistriLux said there is no
  fixed deadline (preferably within the same business week).
- Editing or deleting contacts, and pagination.
- Risk history per customer (only the latest calculation is served).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | `ChurnRisk`: `customerCode`, `calculatedAt`, `probability` (0 to 1), `band` (`HIGH`, `MEDIUM`, `LOW`), `mainReason` (Portuguese, non-empty), `modelVersion`. `ChurnContact`: `customerCode`, `userId`, `contactedAt` (server time of registration), `note` (optional, trimmed, at most 500 characters; blank becomes null). List item: `customerCode`, `customerName`, `segment`, `seller { code, name }` (name of the seller user with that code, or null), `band`, `probability`, `mainReason`, `calculatedAt`, `lastPurchaseAt` (latest receivable issue date or null), `revenueLast12MonthsCents`, `lastContact { contactedAt, user { id, name }, note }` or null. |
| Uniqueness | One `ChurnRisk` per `customerCode` and `calculatedAt`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Listing    | Latest calculation of each customer with status `ACTIVE`; the band filter applies to that latest calculation. Default bands `HIGH` and `MEDIUM`; `band` selects one band, `LOW` included. `sellerCode` and `segment` are exact matches. Order: probability descending, then customer code. Revenue: sum of receivables (ERP and spreadsheet, any status) issued in the 12 months before the request. Seller: own portfolio and own contacts only. Manager and finance: every customer and every contact (meeting 2026-12-02).                                                                                                                                          |
| Update     | Contacts are append-only; nothing is edited.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Errors     | 401 without a valid session; 403 for admin and for a seller without a seller code; 404 when the customer does not exist or is outside the seller's portfolio (contact route); 400 for an invalid filter or a note over 500 characters. `GET /customers/:code` keeps its errors. Problem Details for every error.                                                                                                                                                                                                                                                                                                                                                       |

## Acceptance criteria

- [x] Given two calculations for the same customer, when the list is read, then only the most recent appears.
- [x] Given a customer whose latest calculation is `LOW` and an older one `HIGH`, when the list is read without filters, then the customer does not appear.
- [x] Given the manager, when she filters by seller and segment, then she sees only the matching customers, highest risk first.
- [x] Given a seller, when they list, then they see only their own portfolio.
- [x] Given an inactive or blocked customer with a calculation, when the list is read, then the customer does not appear.
- [x] Given a list item, when it is read, then it carries seller code and name, last purchase, and revenue of the last 12 months.
- [x] Given a seller who records a contact, when the manager reads the list, then she sees the contact with date and user; another seller does not see that record.
- [x] Given a seller, when they record a contact for a customer outside their portfolio or an unknown customer, then the API answers 404.
- [x] Given a note over 500 characters, when a contact is recorded, then the API answers 400.
- [x] Given an admin, when they list or record a contact, then the API answers 403; without a session, 401.
- [x] Given a customer with a calculated risk, when the detail is read, then it carries band, main reason, and calculation date of the latest calculation; without a calculation, `churnRisk` is null.
- [x] Given `NODE_ENV=production`, when the sample script runs, then it stops before writing anything.

## Technical constraints

- Portfolio rule from `src/shared/customer-portfolio.ts` (ADR 0008).
- The `ChurnRisk` table is the contract with #25: the model writes to it; no route writes risk.
- New, additive migration; applied migrations stay untouched.
- New module `src/modules/churn-risks/`; `customers` reads the risk through its own repository (modules do not import modules).
- Zod validates query, params, body, and responses; the same schemas generate `openapi.json`.
- HTTP tests with injected repositories and integration tests on Testcontainers Postgres.
- No new dependency.

## Context and references

- PRD v1.1: US-004 (band on the customer detail), US-026, US-027, RN-08, RN-18, RN-20.
- Meeting 2026-12-02: the seller calls preferably within the same business week and records it in the portal (weekends allowed); a seller sees only their own records, the manager and Sérgio see all.
- ADR 0001 (churn model writes results to the portal database), ADR 0008 (shared portfolio rule).
- `ml/README.md` § Churn results written to the portal (F27 contract).
- Unblocks #25 (writing), #26, and #27.

## Pending decisions

None. The card lists none. Six gaps (active means status `ACTIVE`; revenue
from receivables issued in 12 months; seller name from the seller user;
`contactedAt` as server time; seller, manager, and finance may record contacts,
also without a calculation; one `band` value per request) were decided by the
developer on 2026-12-04 under the owner's delegation and may be revised in review.
