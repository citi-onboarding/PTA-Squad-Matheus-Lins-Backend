---
title: Monthly revenue evolution on the dashboard, with detail by seller and category
date: 2026-12-09
owners: [Flávio Norberto Marques de Santana]
tags: [F15, US-015, RN-08, RN-09, RN-13, RN-17, dashboard]
related_specs:
  - openspec/changes/f13-dashboard-indicators/specs/sales-dashboard/spec.md
  - openspec/changes/f11-history-load/specs/legacy-history/spec.md
related_adrs: [ADR-0008, ADR-0010, ADR-0013]
---

# Monthly revenue evolution on the dashboard, with detail by seller and category

## Objective

The manager sees the revenue month by month since January 2025, without
counting any receivable twice, and for a chosen month sees who invoiced it and
what was invoiced (US-015). Revenue follows the rule already used by the weekly
dashboard: the receivables issued in the period, from the spreadsheets before
2026-10-01 and from the ERP from then on (RN-17, ADR 0013). F15, card #42,
sprint 3, 3 story points, due 2026-12-11.

The task spans two repositories: this API, and the `/painel` screen in
`PTA-Squad-Matheus-Lins-web`. Each repository gets its own OpenSpec change and
pull request; the API goes first because the screen consumes its contract.

## Scope

### Included

**API (this repository)**

- `GET /dashboard/monthly-revenue?from=YYYY-MM&to=YYYY-MM`: revenue of each
  month in the range, with its source and the last sync instant.
- `GET /dashboard/monthly-revenue/:month`: revenue of one month by seller and
  by category.
- Both routes in the existing `dashboard` module, reusing the revenue filter of
  the weekly revenue (#22) and `ERP_HISTORY_START` from `src/shared`.
- Category by allocating each receivable over the items of its origin order:
  - spreadsheet receivable → legacy order lines (`LegacyOrderLine`) with the
    same `legacyOrderNumber` and the same customer;
  - ERP receivable → items of the portal order (`OrderItem`) whose
    `erpOrderNumber` and customer match;
  - a receivable without items goes to the "no category identified" group.
- The allocation as a pure function with unit tests.
- Zod schemas for params, query, and response, and `openapi.json` regenerated
  from them.

**Screen (web repository)**

- An "Evolução" section in `/painel` with vertical bars drawn in the project's
  own SVG and an equivalent table. On a 390 px screen the bars stay vertical
  and narrow, with fewer labels on the month axis.
- A chosen month shows the tables by seller and by category.
- Built with the v2 components (Midnight Radiance 2).

### Out of scope / Non-goals

- Synchronizing the items of ERP orders. ERP receivables without a portal order
  stay in the "no category identified" group; bringing ERP items is a separate
  task.
- A new chart library, in the web or in the API.
- The manager app (#27) and any mobile screen.
- Changing the revenue rule, the cut date, or the seller attribution of
  ADR 0013.
- Any change to the ERP sync, the history load, the credit calculation, or the
  weekly revenue and overdue customers routes.
- Revenue by state, by customer, or by product in the month detail.
- Seller or admin access, export, pagination, and response caching.
- Storing the allocation: it is calculated on each request.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | **monthly-revenue:** `{months: [{month, totalCents, source}], lastSyncAt}`. `month` is `YYYY-MM`; `totalCents` is integer cents; `source` is `SPREADSHEET` for months before 2026-10 and `ERP` from 2026-10 on (the cut date is the first day of a month, so each month has one source); `lastSyncAt` is the end of the last successful ERP receivables sync (ISO instant), or `null`, as in the weekly revenue. **monthly-revenue/:month:** `{month, totalCents, bySeller: [{sellerCode, sellerName, totalCents}], byCategory: [{category, totalCents}]}`. `sellerName` repeats `sellerCode`, as in the weekly revenue. A receivable without origin order items is grouped under the literal category `"Sem categoria identificada"`. **Range:** `from` defaults to `2025-01` and `to` to the current month in Recife. All amounts are integer cents; the clients format them as reais (RN-13).                                                                                                                                                                                                                                                  |
| Uniqueness | Each receivable number counts once (ADR 0013). A receivable is matched only with origin orders of its own source and customer: ERP order numbers repeat across customers, and October ERP order numbers coincide with April legacy order numbers (see the F26 change summary).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Listing    | **Month:** first day 00:00 to last day 23:59:59.999 in `America/Recife`, compared with half-open bounds. **Revenue:** sum of `amountCents` of the receivables issued in the month, whatever their payment status (RN-17, ADR 0013). **Months:** ascending, one entry per month of the range, including months without revenue, with `totalCents` 0. **Seller:** the customer's current seller (ADR 0013). **Allocation:** each receivable is split over the categories of its origin order items in proportion to the item value (legacy line `totalCents`, portal item `subtotalCents`), in integer cents, with the remainder on the largest item and, on a tie, on the lowest product code; the category is the product's current `category`. Cancelled legacy lines (`status = CANCELLED`) are left out; a receivable whose order has only cancelled lines goes to `"Sem categoria identificada"`. The sum of `byCategory` and the sum of `bySeller` each equal `totalCents`. `bySeller` and `byCategory` are ordered by `totalCents` descending, then by code or category ascending, as in the weekly revenue; groups with zero are left out. |
| Update     | Not applicable. Both routes only read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Deletion   | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Errors     | 400 when `from`, `to`, or `:month` is not a valid `YYYY-MM` month or is supplied more than once, when `from` is after `to`, or when a month is before 2025-01 or after the current month in Recife; 401 without a valid session; 403 for SELLER and ADMIN (MANAGER and FINANCE are allowed, RN-08). Error bodies use the existing problem shape and never carry internal details.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Acceptance criteria

**API**

- [ ] Given the loaded history, when the manager requests the monthly revenue from 2025-01 to the current month, then the response is 200 with one entry per month, in ascending order.
- [ ] Given a month without receivables inside the range, when the monthly revenue is requested, then that month appears with `totalCents` 0.
- [ ] Given a receivable of 2026-10 present in both sources, when the revenue of 2026-10 is calculated, then it counts once.
- [ ] Given spreadsheet receivables of 2026-09 and ERP receivables of 2026-10, then 2026-09 has source `SPREADSHEET` and 2026-10 has source `ERP`, and both totals count.
- [ ] Given a receivable issued on the last day of a month at 23:30 in Recife (02:30 UTC of the next day), then it counts in the month of the Recife date.
- [ ] Given a chosen month, when the manager requests its detail, then the sum of `bySeller` and the sum of `byCategory` each equal `totalCents`.
- [ ] Given a receivable of R$ 100,00 whose origin order has items of R$ 30,00 in category A and R$ 70,00 in category B, then category A gets R$ 30,00 and category B gets R$ 70,00.
- [ ] Given an allocation that leaves a remainder of cents, then the remainder goes to the largest item and the category sum still equals the receivable amount.
- [ ] Given a receivable without origin order items, then its amount goes to the category `"Sem categoria identificada"`.
- [ ] Given a legacy order with a cancelled line, then the cancelled line receives no share of the receivable; given an order with only cancelled lines, then the receivable goes to `"Sem categoria identificada"`.
- [ ] Given two items of the same largest value, then the remainder of cents goes to the one with the lowest product code.
- [ ] Given no `from` and no `to`, when the monthly revenue is requested, then the range is 2025-01 to the current month in Recife.
- [ ] Given `from` after `to`, a month before 2025-01, or a month after the current one, when either route is called, then the response is 400.
- [ ] Given an ERP receivable whose order number matches a legacy order number, then it is not allocated over the legacy order lines.
- [ ] Given an ERP order number used by two customers and a portal order of one of them, then only that customer's receivable is allocated over the order, and the other goes to "Sem categoria identificada".
- [ ] Given the full history loaded, when the monthly revenue or a month detail is requested, then the response takes less than 3 seconds.
- [ ] Given a seller or an admin, when calling either route, then the response is 403.
- [ ] Given an invalid month such as `2026-13` or `2026-1`, when either route is called, then the response is 400.

**Screen**

- [ ] Given the history, when the manager opens `/painel`, then the "Evolução" section shows one bar per month from 01/2025 to the current month.
- [ ] Given the bars, when the manager chooses a month, then the tables by seller and by category of that month appear and their totals match the month total.
- [ ] Given only the keyboard, when the manager moves through the chart, then each bar receives focus and announces the month and the amount in reais; the equivalent table is available.
- [ ] Given a 390 px wide screen, when the section is shown, then every month keeps a vertical bar and the section fits without horizontal scrolling.
- [ ] Given an API failure, when the section loads, then an error with a retry action is shown, as in the rest of the dashboard.

## Technical constraints

- The allocation is a pure function with unit tests; integration test with
  receivables of both sources.
- The routes stay in the `dashboard` module, which imports no other module; the
  revenue filter and `ERP_HISTORY_START` are reused, not copied. The repository
  is injected through an interface; the service receives the evaluation
  instant.
- Validation and OpenAPI from the same Zod schemas.
- No new dependency in either repository; the chart is drawn with SVG.
- Any migration is new and additive, only if the response time measurement
  requires it.
- Logs never carry customer names, CNPJs, or amounts per customer.
- Web: v2 components; amounts formatted as `R$ 1.234,56` (RN-13).

## Context and references

- PRD: US-015, RN-17, and the dashboard requirement of less than 3 s.
- ADR 0013 (revenue from issued receivables), ADR 0010 (history load),
  ADR 0008 (credit and portfolio rules).
- `src/modules/dashboard/dashboard.repository.ts` (`revenueFilter`,
  `lastSyncAt`); `src/shared/erp-history-start.ts`.
- `prisma/schema.prisma`: `Receivable.legacyOrderNumber`,
  `Receivable.erpOrderNumber`, `LegacyOrderLine`, `Order`, `OrderItem`,
  `Product.category`.
- `docs/changes/f26-churn-features.md`: ERP order numbers repeat across
  customers and coincide with legacy numbers.
- Web: `src/features/dashboard/` (the `/painel` page of #23).
- Depends on the dashboard indicators API (#22), the dashboard screen (#23),
  and the history load (sprint 2), all merged. Unblocks nothing in this sprint.
- ADR 0021 (to be written in this change): revenue by category through the
  allocation over the origin order items.

## Pending decisions

None. Resolved on 2026-12-09 by the task owner:

- **D1 (a):** `from` defaults to `2025-01` and `to` to the current month in
  Recife; `from` after `to`, a month before 2025-01, or a future month returns 400.
- **D2 (a):** months without revenue are listed with `totalCents` 0, so every
  month has a bar.
- **D3 (a):** cancelled legacy lines are left out of the allocation; an order
  with only cancelled lines sends its receivable to
  `"Sem categoria identificada"`.
- **D4 (a):** on a tie for the largest item, the remainder goes to the lowest
  product code.
- **D5 (a):** the API returns the literal category
  `"Sem categoria identificada"`.
- **D6 (a):** a new ADR 0021 records the allocation rule, created as Proposed
  for Matheus to accept.
- **D7 (b):** on a 390 px screen the chart keeps narrow vertical bars, with
  fewer labels on the month axis.

ERP receivables of a month without a portal order (almost all of 2026-10 to
2026-12 in the 2026-12-01 data) fall under `"Sem categoria identificada"`; the
card accepts this, and bringing ERP order items is a separate task.
