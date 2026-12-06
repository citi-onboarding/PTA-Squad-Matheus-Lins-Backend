---
title: Dashboard indicators API — weekly revenue and overdue customers
date: 2026-12-04
owners: [Flávio Norberto Marques de Santana]
tags: [F13, US-013, F14, US-014, RN-01, RN-08, RN-09, RN-13, RN-17, dashboard]
related_specs:
  - openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md
  - openspec/changes/f11-history-load/specs/legacy-history/spec.md
related_adrs: [ADR-0005, ADR-0008, ADR-0010]
---

# Dashboard indicators API — weekly revenue and overdue customers

## Objective

Give the sales dashboard (#23) and the manager app (#27) the weekly numbers
without manual work: the revenue of the week by seller and by state, compared
with the previous week, and the customers with overdue receivables (US-013,
US-014). In the meeting of 2026-12-02, sales were defined as revenue: the
receivables issued in the period. F13 and F14, sprint 3, 3 story points, due
2026-12-11.

## Scope

### Included

- `GET /dashboard/weekly-revenue?week=YYYY-MM-DD`: `week` is any day of the
  wanted week; when omitted, the current week.
- `GET /dashboard/overdue-customers?sellerCode=`: `sellerCode` is optional.
- A new `dashboard` module wired in `src/app`, with Zod schemas for query and
  response and `openapi.json` regenerated from them.
- A shared definition of the overdue receivables and of the days late, reused
  from `src/shared/customer-credit.ts` (ADR 0008) instead of copied.
- An index on `Receivable.issuedAt` in a new migration, only if the response
  time measurement with the full history requires it.

### Out of scope / Non-goals

- The dashboard screen (#23) and the manager app (#27).
- Month-over-month evolution (F15, Should).
- Receivable detail per customer: it already exists in `GET /customers/:code`.
- Seller or admin access to these routes, a seller filter on the weekly
  revenue, pagination, and response caching.
- Any change to the ERP sync, the history load, or the credit calculation.
- Making `User.sellerCode` unique. See "Follow-up outside this task".

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | **weekly-revenue:** `weekStart` and `weekEnd` (`YYYY-MM-DD`, Monday and Sunday); `totalCents` and `previousTotalCents` (integer cents); `variationCents` = `totalCents − previousTotalCents`; `variationPercent` = variation ÷ previous total × 100, rounded to one decimal place, or `null` when `previousTotalCents` is 0; `bySeller` `[{sellerCode, sellerName, totalCents}]`; `byState` `[{state, totalCents}]`; `lastSyncAt` = end of the last successful ERP receivables sync (ISO instant), or `null` when there is none. **overdue-customers:** an array of `{code, legalName, sellerCode, sellerName, overdueCents, maxDaysLate, overdueCount}`. **Seller name:** the ERP identifies a customer's seller by name, so `Customer.sellerCode` already is the seller name (see `seed-initial-users.ts`); `sellerName` repeats `sellerCode`. Both fields stay so the contract the screens expect does not change; the design records this. All amounts are integer cents; the clients format them as reais (RN-13).  |
| Uniqueness | Each receivable number counts once (`Receivable.number` is unique; the history load discards a spreadsheet row whose number the ERP has, ADR 0010).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Listing    | **Week:** Monday 00:00 to Sunday 23:59:59.999 in `America/Recife` (UTC−3, no daylight saving time). **Revenue:** sum of `amountCents` of the receivables issued in the week, whatever their payment status: `source = ERP` issued from 2026-10-01, `source = SPREADSHEET` issued before 2026-10-01 (RN-17). Reversed receivables were already discarded by the load. **Seller and state:** the customer's current ones (`Customer.sellerCode`, `Customer.state`). `bySeller` and `byState` are ordered by `totalCents` descending, then by code or state ascending; groups with zero are left out. **Overdue customers:** only ERP receivables with stored status OVERDUE, the same rule as the credit (ADR 0008). Days late compare civil dates in `America/Recife`, floored at zero. Customers are included whatever their status. The list is ordered by `maxDaysLate` descending, then `overdueCents` descending, then `code` ascending. `sellerCode` filters by exact match; an unknown code returns an empty list. |
| Update     | Not applicable. Both routes only read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Errors     | 400 when `week` is not a valid `YYYY-MM-DD` calendar date (for example `2026-02-30`) or `sellerCode` is blank; 401 without a valid session; 403 for SELLER and ADMIN (MANAGER and FINANCE are allowed, RN-08). Error bodies use the existing problem shape and never carry internal details.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Acceptance criteria

- [ ] Given receivables issued on 2026-11-23 and 2026-11-30, when the manager requests the week of 2026-11-30, then the response is 200, the total is the one of the week of 2026-11-30, and the comparison uses the week of 2026-11-23.
- [ ] Given any day of a week as `week` (for example 2026-12-03), when the manager requests it, then `weekStart` is that week's Monday and `weekEnd` its Sunday.
- [ ] Given no `week`, when the manager requests the revenue, then the current week in `America/Recife` is returned.
- [ ] Given a receivable issued on Sunday at 23:30 in Recife (Monday 02:30 UTC), when its week is requested, then it counts in the Sunday's week.
- [ ] Given an October receivable present in both sources, when the revenue is calculated, then it counts once.
- [ ] Given a spreadsheet receivable issued before 2026-10-01 and an ERP receivable issued after, when their weeks are requested, then both count.
- [ ] Given a previous week without revenue, then `variationPercent` is `null`.
- [ ] Given receivables of customers of different sellers and states, when the week is requested, then `bySeller` and `byState` add up to `totalCents`, using each customer's current seller and state.
- [ ] Given customers with overdue ERP receivables, when the manager requests the overdue customers, then the list goes from the largest delay to the smallest, with overdue amount, number of overdue receivables, and seller.
- [ ] Given a customer whose only overdue receivables come from the spreadsheets, when the overdue customers are requested, then that customer is not listed.
- [ ] Given the seller filter, then only customers of that portfolio appear; an unknown seller returns 200 with an empty list.
- [ ] Given the full history loaded, when the dashboard requests a week, then the response takes less than 3 seconds.
- [ ] Given a seller or an admin, when calling either route, then the response is 403.
- [ ] Given an invalid `week`, when the revenue is requested, then the response is 400.

## Technical constraints

- Credit and portfolio rules come from `src/shared` (ADR 0008); the overdue
  receivable rule is not duplicated.
- New `dashboard` module that imports no other module; the last sync instant
  is read from `SyncRun` by the module's own repository. The repository is
  injected through an interface; the service receives the evaluation instant.
- Validation and OpenAPI from the same Zod schemas.
- Integration test with receivables of both sources.
- No new dependency. Any migration is new and additive.
- Logs never carry customer names, CNPJs, or amounts per customer.

## Context and references

- PRD: US-013, US-014, RN-17, and the dashboard requirement of less than 3 s.
- Meeting of 2026-12-02: sales are revenue (issued receivables), by state and
  by seller.
- ADR 0008 and `src/shared/customer-credit.ts` (`creditReceivableFilter`,
  overdue days); `src/shared/customer-portfolio.ts`.
- ADR 0010 and `src/modules/history-load/history-load.receivables.ts`
  (`erp_wins`, October rows left pending).
- `src/shared/http/require-role.ts` for the 403.
- Depends on "Load and clean the orders from the legacy spreadsheets" (#17,
  merged). Unblocks the dashboard screen (#23) and the manager app (#27).

## Pending decisions

None. Resolved on 2026-12-04 by the task owner, following the recommendations
of the task review:

- Revenue follows RN-17 literally: ERP from 2026-10-01, spreadsheets before.
- `lastSyncAt` is the last successful ERP receivables sync, `null` without one.
- `variationPercent` has one decimal place and is `null` for a zero previous week.
- Ordering and tie-breaks as in "Listing"; zero groups left out.
- An unknown `sellerCode` returns an empty list; inactive and blocked customers
  are listed.
- An impossible calendar date in `week` returns 400.
- `sellerName` repeats `sellerCode`, because the ERP seller code is the seller
  name.

The Monday-to-Sunday week and the seller from the current portfolio go into the
rules now and will be confirmed with DistriLux on 2026-12-07; a different
answer becomes a specification update.

## Follow-up outside this task

`User.sellerCode` has no unique constraint, so the database accepts two users
with the same portfolio. This task does not depend on it, because `sellerName`
comes from the customer. Question for the manager (non-critical): can a
portfolio have more than one user, for example during a handover or with an
assistant? If not, a separate `chore/unique-seller-code` change adds the
validation and a new migration with the unique index, after checking that no
environment has duplicates.
