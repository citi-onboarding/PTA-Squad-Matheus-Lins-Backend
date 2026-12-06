## Why

The manager and finance build the weekly sales figures by hand from the ERP and the old spreadsheets, and they find late customers by scanning receivables customer by customer. The sales dashboard (#23) and the manager app (#27) need these numbers from the API: the revenue of the week by seller and by state compared with the previous week (F13, US-013), and the customers with overdue receivables (F14, US-014). In the meeting of 2026-12-02, sales were defined as revenue, that is, the receivables issued in the period (RN-17). The history load (F11) now holds the receivables issued before 2026-10-01, so the comparison works across the ERP start date.

## What Changes

- New `GET /dashboard/weekly-revenue?week=YYYY-MM-DD`:
  - `week` is any day of the wanted week; without it, the current week. A week runs from Monday to Sunday in `America/Recife`;
  - revenue is the sum of the amounts of the receivables issued in the week, whatever their payment status: ERP receivables issued from 2026-10-01 and spreadsheet receivables issued before (RN-17). Each receivable number counts once;
  - the response carries the week bounds, the total, the previous week's total, the variation in cents and in percent (`null` when the previous week is zero), the totals by seller and by state using the customer's current seller and state, and the instant of the last successful ERP receivables sync.
- New `GET /dashboard/overdue-customers?sellerCode=`:
  - one entry per customer with overdue ERP receivables, the same rule as the credit (ADR 0008): legal name, seller, overdue amount, number of overdue receivables, and the largest number of days late;
  - ordered from the largest delay to the smallest; `sellerCode` filters one portfolio.
- Both routes are for MANAGER and FINANCE only; SELLER and ADMIN receive 403 (RN-08). An invalid `week` or a blank `sellerCode` receives 400.
- `sellerName` repeats `sellerCode`, because the ERP identifies a seller by name.
- All amounts are integer cents; the clients format them as reais (RN-13).

### Out of scope

- The dashboard screen (#23) and the manager app (#27).
- Month-over-month evolution (F15).
- Receivable detail per customer, already in `GET /customers/:code`.
- Seller or admin access, a seller filter on the weekly revenue, pagination, and caching.
- Any change to the ERP sync, the history load, or the credit calculation and its values.
- Making `User.sellerCode` unique, which is a separate question for the manager.

## Capabilities

### New Capabilities

- `sales-dashboard`: the weekly revenue with its previous-week comparison and its seller and state breakdown, and the overdue customer list, for managers and finance (US-013, US-014).

### Modified Capabilities

None. The overdue receivable rule of `customer-credit` (F04, change `f04-customer-credit-api`) is reused without changing its requirements.

## Impact

- **Business:** the manager sees the week's revenue and the late customers without manual work, with one definition of revenue across the ERP start date and one definition of overdue shared with credit.
- **API:** two new read-only routes under `/dashboard`, with Zod validation of query and response and a regenerated `openapi.json`. Existing routes are unchanged.
- **Database:** no schema change is expected. An additive migration with an index on `Receivable.issuedAt` is added only if the measurement with the full history exceeds the budget of 3 seconds.
- **Code:** a new `dashboard` module that imports no other module; the overdue filter and the days-late calculation are exposed from `src/shared/customer-credit.ts` instead of being copied.
- **Dependencies:** none new.
- **Security and privacy:** access is enforced by the API (RN-08). Logs never carry customer names, CNPJs, or amounts per customer.
- **Observability:** existing request logging; no new metric.
- **Documentation:** `docs/changes/f13-dashboard-indicators.md`. An ADR is evaluated at closing for the revenue definition (issued receivables, source by date).
