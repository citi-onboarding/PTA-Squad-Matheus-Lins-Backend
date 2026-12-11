## Purpose

Give the commercial manager visibility into overdue finance decisions across
seller portfolios in the DistriLux mobile app.

## ADDED Requirements

### Requirement: List overdue finance decisions

For F17 (US-017), `GET /alerts/awaiting-finance` SHALL return orders currently
in `AWAITING_FINANCE` for strictly more than one business day. The wait SHALL
start at the latest recorded entry into that status (RN-12). The API SHALL
return `{ items: [{ orderId, customerName, sellerName, totalCents, forwardedAt,
businessDaysWaiting }] }`. The total SHALL use integer cents (RN-13),
`forwardedAt` SHALL be the recorded ISO timestamp, and `businessDaysWaiting`
SHALL count completed business days.

The wait SHALL count Monday through Friday in `America/Recife`, without
holiday adjustments. A weekday forward SHALL qualify strictly after the
same local time on the next business day. A Saturday or Sunday forward
SHALL start aging Monday at 00:00 local time. A missing entry SHALL accrue
zero wait under the task #34 convention, so the order SHALL be omitted.

#### Scenario: Overdue orders across portfolios

- **WHEN** the manager requests alerts and orders from different portfolios have waited more than one business day
- **THEN** the API returns 200 with those orders and their customer, seller, and total.

#### Scenario: The order is no longer awaiting finance

- **WHEN** the manager requests alerts after a finance decision moved the order out of `AWAITING_FINANCE`
- **THEN** the API returns 200 without that order.

#### Scenario: The most recent entry is at the threshold

- **WHEN** the manager requests alerts and an order's latest entry into `AWAITING_FINANCE` was exactly one business day ago, even if an earlier entry was older
- **THEN** the API returns 200 without that order.

#### Scenario: Friday forwarding crosses a weekend

- **WHEN** a manager requests alerts for an order forwarded on Friday at 15:00 Recife time
- **THEN** the order is absent through Monday at 15:00 and is included after that instant if still awaiting finance.

#### Scenario: Saturday or Sunday forwarding

- **WHEN** an order is forwarded on Saturday or Sunday in Recife
- **THEN** the wait begins on Monday at 00:00 Recife time and the order qualifies only after Tuesday at 00:00.

#### Scenario: No recorded finance entry

- **WHEN** an order is awaiting finance without a recorded entry into that status
- **THEN** the order is absent even if its creation date is older than one business day.

#### Scenario: No orders qualify

- **WHEN** the manager requests alerts and no orders qualify
- **THEN** the API returns 200 with `{ items: [] }`.

### Requirement: Restrict the alert feed to the manager

The finance alert feed SHALL require an authenticated `MANAGER` (RN-08).

#### Scenario: Missing or invalid session

- **WHEN** a caller requests the feed without a valid session
- **THEN** the API returns 401.

#### Scenario: Other authenticated roles

- **WHEN** a `SELLER`, `FINANCE`, or `ADMIN` requests the feed
- **THEN** the API returns 403.
