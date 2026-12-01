## Why

No order may leave above the customer's limit or for a customer who is not active (F06, US-006, RN-01, RN-02, RN-03). The portal's customer data can be up to one hour old (US-002), so a customer blocked in the ERP or a receivable issued since the last sync would be missed. At submission, the portal must check the ERP again and decide with fresh data.

## What Changes

- The ERP client lists receivables of one customer (`GET /v1/titulos?cliente=`), through `src/shared/erp` only.
- A customer refresh reads the customer (`GET /v1/clientes/{codigo}`) and its receivables from the ERP, stores them with the existing sync mappers and upserts, and returns the available limit recalculated with the shared credit rule (F04) over every unpaid receivable of the customer, including those from the legacy history.
- An order credit check, called by the submission flow (no route of its own), returns `{ allowed, reason, availableLimitCents, totalCents, excessCents, customerStatus }`:
  - allowed when the customer is ACTIVE in the ERP and the order total is at most the recalculated available limit;
  - `CUSTOMER_NOT_ACTIVE` when the customer is BLOCKED or INACTIVE in the ERP, or no longer exists there; the order stays DRAFT;
  - `CREDIT_LIMIT_EXCEEDED` when the total is above the limit; the order becomes CREDIT_BLOCKED and the status history records date, time, and the user who submitted (RN-12);
  - `ERP_UNAVAILABLE` when the ERP still fails after the client's retries or returns invalid customer or receivable data; nothing is released on old or incomplete data.
- Blocks are returned, never thrown; the caller decides the HTTP answer.

### Out of scope

- Sending the order to the ERP, finance approval (US-008), expiry of blocked orders (open question, PRD 12.4), and the customer record's Refresh button.
- Any HTTP route.

## Capabilities

### New Capabilities

- `order-credit-check`: deciding at submission, with customer status and receivables refreshed from the ERP, whether an order may leave, and recording credit blocks.

### Modified Capabilities

None.

## Impact

- **Business:** enforces RN-01 to RN-03 with data no older than the submission itself; unblocks "Send the order to the ERP" and "Refresh the customer now".
- **API:** none; the check is a function for the submission flow.
- **Database:** no migration. The F05 model already has the `CREDIT_BLOCKED` status and the status history with user and time. The refresh updates the customer and its ERP receivables.
- **ERP:** two calls per check (customer, then that customer's receivables), with the client's existing retries and rate-limit waits; the ERP key stays in `src/shared/erp` (RN-14).
- **Security:** no order is released when the ERP cannot confirm the customer's state.
- **Observability:** no new logs; ERP failures surface as `ERP_UNAVAILABLE` to the caller.
- **Documentation:** `docs/changes/f06-credit-guard.md`; ADR evaluated during consolidation.
