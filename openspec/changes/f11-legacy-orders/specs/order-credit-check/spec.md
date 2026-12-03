## MODIFIED Requirements

### Requirement: Customer data is refreshed from the ERP before deciding

Before deciding, the system MUST read the customer and that customer's receivables from the ERP, store them, and recalculate the available limit as the credit limit minus every OPEN and OVERDUE receivable of the customer that came from the ERP (RN-01). Receivables loaded from the legacy spreadsheets MUST NOT reduce the available limit, whatever their status (RN-09).

#### Scenario: Customer blocked in the ERP after the draft

- **WHEN** a customer stored as ACTIVE is BLOCKED in the ERP and an order of that customer is checked
- **THEN** the stored customer status becomes BLOCKED

#### Scenario: Receivable issued since the last sync

- **WHEN** the ERP has an open receivable for the customer that is not stored yet and an order is checked
- **THEN** the receivable is stored and its amount is subtracted from the available limit

#### Scenario: Receivable paid since the last sync

- **WHEN** a receivable of the customer is stored as OPEN, the ERP now returns it as PAID, and an order is checked
- **THEN** the stored receivable becomes PAID and its amount is not subtracted from the available limit

#### Scenario: Spreadsheet receivables do not count

- **WHEN** an ACTIVE customer has a credit limit of 5000000 cents, an OPEN ERP receivable of 1000000 cents, and an unpaid spreadsheet receivable of 2000000 cents, and an order of 3500000 cents is checked
- **THEN** the result is `allowed=true` with `availableLimitCents=4000000` and `excessCents=0`

#### Scenario: Above the ERP-only limit is still blocked

- **WHEN** the same customer has an order of 4500000 cents checked
- **THEN** the result is `allowed=false`, `reason=CREDIT_LIMIT_EXCEEDED`, `availableLimitCents=4000000`, `totalCents=4500000`, and `excessCents=500000`
- **AND** the order status is CREDIT_BLOCKED
