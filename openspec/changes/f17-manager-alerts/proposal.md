## Why

F17 (US-017, Sprint 3 task #43) needs a manager-only feed of orders that have
waited more than one business day for finance. The mobile Alerts tab already
has navigation, and task #39 supplies contract notices under RN-11.

## What Changes

- Add a read-only finance alert feed at `GET /alerts/awaiting-finance`.
- Use the latest recorded entry into `AWAITING_FINANCE` (RN-12) and enforce manager access across portfolios (RN-08).
- Reuse the existing contract notice feed in mobile. Finance transitions, approval and refusal in the app, contract notice endpoints, holidays, and push notifications are outside this backend change.

## Capabilities

### New Capabilities

- `finance-wait-alerts` for the manager's view of overdue finance decisions.

### Modified Capabilities

None.

## Impact

Add a validated and documented API response with integer cents (RN-13).
Reuse existing persistence without a migration or an ERP call. Apply existing
authentication and request logging without adding payload or personal data
to logs. See [the task](../../../docs/tasks/f17-manager-alerts.md) for the approved calendar and response contract.
