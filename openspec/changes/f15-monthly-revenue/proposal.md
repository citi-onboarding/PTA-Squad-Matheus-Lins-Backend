## Why

The manager can see the revenue of one week (F13), but not how revenue evolves since January 2025, and has no way to see who invoiced a month and which product categories it came from (F15, US-015). Today this means combining the ERP and the old spreadsheets by hand, with the risk of counting October 2026 twice. The history load (F11) and the weekly revenue (#22) already give one definition of revenue across the ERP start date (RN-17, ADR 0013), so the monthly view can reuse it.

## What Changes

- New `GET /dashboard/monthly-revenue?from=YYYY-MM&to=YYYY-MM`:
  - one entry per month of the range, in ascending order, including months without revenue with `totalCents` 0;
  - each month carries its `source`: `SPREADSHEET` before 2026-10 and `ERP` from 2026-10 on;
  - `from` defaults to `2025-01` and `to` to the current month in `America/Recife`;
  - the response carries `lastSyncAt`, the end of the last successful ERP receivables sync, as in the weekly revenue.
- New `GET /dashboard/monthly-revenue/:month`:
  - the month total, the totals by seller (the customer's current seller, ADR 0013), and the totals by product category;
  - each receivable is allocated over the items of its origin order in proportion to the item value, in integer cents, with the remainder on the largest item and, on a tie, on the lowest product code;
  - a spreadsheet receivable uses the invoiced lines of its legacy order (same order number and customer); an ERP receivable uses the items of the portal order with the same ERP order number and customer. The two sources are never crossed;
  - a receivable without such items goes to the category `"Sem categoria identificada"`;
  - the sums by seller and by category each equal the month total.
- Revenue of a month follows the weekly rule: receivables issued in the month in `America/Recife`, whatever their payment status, ERP from 2026-10-01 and spreadsheets before, each receivable number once (RN-17).
- Both routes are for MANAGER and FINANCE only; SELLER and ADMIN receive 403 (RN-08). A malformed month, `from` after `to`, a month before 2025-01, or a month after the current one receives 400.
- All amounts are integer cents; the clients format them as reais (RN-13).

### Out of scope

- The "Evolução" section of the `/painel` screen: it is built in the web repository, in its own change, from this contract.
- Synchronizing the items of ERP orders. ERP receivables without a portal order stay in `"Sem categoria identificada"`.
- Any chart library, the manager app (#27), and any mobile screen.
- Changing the revenue rule, the cut date, or the seller attribution of ADR 0013.
- Any change to the weekly revenue and overdue customers routes, the ERP sync, the history load, or credit.
- Revenue by state, by customer, or by product in the month detail; export, pagination, caching, and storing the allocation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sales-dashboard`: adds the monthly revenue evolution and the detail of one month by seller and by category (US-015). The capability is introduced by the change `f13-dashboard-indicators`, which is not archived yet; this change only adds requirements, so `f13-dashboard-indicators` must be archived first.

## Impact

- **Business:** the manager sees the revenue of every month since January 2025 without manual work and without double counting, and can explain a month by seller and by product category.
- **API:** two new read-only routes under `/dashboard`, with Zod validation of params, query, and response and a regenerated `openapi.json`. Existing routes are unchanged.
- **Database:** no schema change is expected. The detail reads receivables, legacy order lines, portal orders and items, and product categories. A new additive migration is added only if the measurement with the full history needs an index.
- **Code:** the `dashboard` module grows; it still imports no other module and reuses the revenue filter and `ERP_HISTORY_START`. The allocation is a pure function.
- **Dependencies:** none new.
- **Security and privacy:** access is enforced by the API (RN-08). The existing request log already drops the query string of `/dashboard` paths; logs never carry customer names, CNPJs, or amounts per customer.
- **Observability:** existing request logging; no new metric.
- **Documentation:** `docs/changes/f15-monthly-revenue.md` and ADR 0019 for the allocation of revenue by category, created as Proposed.
- **Known limitation:** in the 2026-12-01 data no portal order had an ERP number yet, so almost all revenue from 2026-10 on falls under `"Sem categoria identificada"` until ERP order items are brought in a separate task.
