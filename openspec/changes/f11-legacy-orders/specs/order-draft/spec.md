## MODIFIED Requirements

### Requirement: The order shows totals against the available limit

The system SHALL answer `GET /orders/:id` with the items (product code, description, unit, quantity, unit price, subtotal), the total, the customer's available limit (credit limit minus OPEN and OVERDUE receivables that came from the ERP, the same value the customer record shows; receivables loaded from the legacy spreadsheets do not count, RN-01, RN-09), the excess (`max(0, total − available limit)`), the status, and `updatedAt`. Every item change MUST recalculate the total, the available limit, and the excess, and MUST update `updatedAt`.

#### Scenario: Totals after a change

- **WHEN** a customer with an available limit of 250000 cents has an order whose items total 300000 cents and the order is read
- **THEN** the total is 300000, the available limit is 250000, and the excess is 50000

#### Scenario: Stored data outside the order contract

- **WHEN** the stored order cannot be serialized within the order contract
- **THEN** the response is a generic 500 Problem Details, not a 400

#### Scenario: Auto-save time

- **WHEN** an item is added to an order
- **THEN** the order's `updatedAt` is the time of that change

#### Scenario: Same limit as the customer record

- **WHEN** a customer has an OPEN ERP receivable and an OPEN spreadsheet receivable, and both its draft order and its customer record are read
- **THEN** the order's available limit equals the record's available limit, which counts only the ERP receivable, and the excess is calculated from it
