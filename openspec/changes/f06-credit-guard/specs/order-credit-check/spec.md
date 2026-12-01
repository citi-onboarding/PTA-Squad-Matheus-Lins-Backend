## Purpose

Decides at submission, with the customer's status and receivables refreshed from the ERP, whether an order may leave, and records credit blocks, so no order leaves above the limit or for a customer who is not active (F06, US-006, RN-01, RN-02, RN-03, RN-12).

## ADDED Requirements

### Requirement: Receivables can be read per customer from the ERP

The system SHALL read the receivables of a single customer from the ERP by sending the customer code as the `cliente` filter of `GET /v1/titulos`, across every page.

#### Scenario: Customer filter is sent

- **WHEN** the receivables of customer `C0016` are read from the ERP
- **THEN** every receivables request carries `cliente=C0016`

#### Scenario: Listing without a customer sends no filter

- **WHEN** receivables are read from the ERP without a customer code, as the scheduled sync does
- **THEN** no receivables request carries a `cliente` filter

### Requirement: Customer data is refreshed from the ERP before deciding

Before deciding, the system MUST read the customer and that customer's receivables from the ERP, store them, and recalculate the available limit as the credit limit minus every OPEN and OVERDUE receivable of the customer, including receivables loaded from the legacy history (RN-01).

#### Scenario: Customer blocked in the ERP after the draft

- **WHEN** a customer stored as ACTIVE is BLOCKED in the ERP and an order of that customer is checked
- **THEN** the stored customer status becomes BLOCKED

#### Scenario: Receivable issued since the last sync

- **WHEN** the ERP has an open receivable for the customer that is not stored yet and an order is checked
- **THEN** the receivable is stored and its amount is subtracted from the available limit

#### Scenario: Legacy receivables still count

- **WHEN** the customer has an unpaid receivable from the legacy history and an order is checked
- **THEN** its amount is subtracted from the available limit

### Requirement: An order within the limit of an active customer is allowed

The system SHALL allow an order when the customer is ACTIVE in the ERP and the order total is at most the recalculated available limit, returning `allowed=true` with the available limit, the total, zero excess, and the customer status.

#### Scenario: Total within the limit

- **WHEN** an ACTIVE customer has an available limit of 250000 cents and an order of 250000 cents is checked
- **THEN** the result is `allowed=true`, `availableLimitCents=250000`, `totalCents=250000`, `excessCents=0`, and `customerStatus=ACTIVE`
- **AND** the order stays DRAFT

### Requirement: An order above the limit is credit-blocked

When the order total is above the recalculated available limit of an ACTIVE customer, the system MUST return `allowed=false` with reason `CREDIT_LIMIT_EXCEEDED`, the available limit, the total, and the excess. When the order is DRAFT, the system MUST set it to CREDIT_BLOCKED and MUST record the change in the status history with date, time, and the user who submitted (RN-03, RN-12).

#### Scenario: Total above the limit

- **WHEN** an ACTIVE customer has an available limit of 250000 cents and an order of 300000 cents submitted by user U is checked
- **THEN** the result is `allowed=false`, `reason=CREDIT_LIMIT_EXCEEDED`, `availableLimitCents=250000`, `totalCents=300000`, and `excessCents=50000`
- **AND** the order status is CREDIT_BLOCKED
- **AND** the status history has an entry from DRAFT to CREDIT_BLOCKED with user U and the check time

#### Scenario: Negative available limit

- **WHEN** the customer's unpaid receivables exceed the credit limit and any order is checked
- **THEN** the result is `allowed=false` with `CREDIT_LIMIT_EXCEEDED` and the excess counts from the negative limit

#### Scenario: Order already credit-blocked is checked again

- **WHEN** an order already CREDIT_BLOCKED is checked and is still above the limit
- **THEN** the result is `allowed=false` with `CREDIT_LIMIT_EXCEEDED`
- **AND** no new status history entry is recorded

### Requirement: The check only changes draft orders

The system SHALL return the credit decision for an order in any status, but MUST change only a DRAFT order (DRAFT to CREDIT_BLOCKED) and MUST NOT unblock a CREDIT_BLOCKED order; releasing a blocked order belongs to finance approval (US-008) and moving an order forward belongs to the submission flow.

#### Scenario: Credit-blocked order that fits again

- **WHEN** an order is CREDIT_BLOCKED, the customer's limit now covers its total, and it is checked
- **THEN** the result is `allowed=true`
- **AND** the order stays CREDIT_BLOCKED with no new status history entry

#### Scenario: Non-draft order above the limit

- **WHEN** an order in AWAITING_FINANCE is above the limit and is checked
- **THEN** the result is `allowed=false` with `CREDIT_LIMIT_EXCEEDED`
- **AND** the order stays AWAITING_FINANCE with no new status history entry

### Requirement: An order of a customer who is not active is not allowed

When the customer is BLOCKED or INACTIVE in the ERP, or no longer exists there, the system MUST return `allowed=false` with reason `CUSTOMER_NOT_ACTIVE` and the customer status (`null` when the customer no longer exists in the ERP), and the order MUST NOT change (RN-02).

#### Scenario: Blocked customer

- **WHEN** the customer is BLOCKED in the ERP and an order within the limit is checked
- **THEN** the result is `allowed=false`, `reason=CUSTOMER_NOT_ACTIVE`, and `customerStatus=BLOCKED`
- **AND** the order stays DRAFT with no new status history entry

#### Scenario: Inactive customer

- **WHEN** the customer is INACTIVE in the ERP and an order is checked
- **THEN** the result is `allowed=false` with `CUSTOMER_NOT_ACTIVE` and `customerStatus=INACTIVE`

#### Scenario: Customer no longer in the ERP

- **WHEN** the ERP answers 404 for the customer and an order is checked
- **THEN** the result is `allowed=false` with `CUSTOMER_NOT_ACTIVE`

### Requirement: Nothing is allowed without confirmed ERP data

When the ERP still fails after the client's retries, asks to wait longer than the client waits (for example, the daily limit), or returns customer or receivable data that does not match its contract, the system MUST return `allowed=false` with reason `ERP_UNAVAILABLE`, MUST NOT change the order, and MUST NOT decide from stored data.

#### Scenario: ERP unavailable on every attempt

- **WHEN** the ERP answers 503 to every attempt and an order is checked
- **THEN** the result is `allowed=false` with `reason=ERP_UNAVAILABLE`
- **AND** the order and its status history are unchanged

#### Scenario: ERP daily limit reached

- **WHEN** the ERP answers 429 asking to wait one hour and an order is checked
- **THEN** the result is `allowed=false` with `reason=ERP_UNAVAILABLE`
- **AND** the order is unchanged

#### Scenario: Invalid customer from the ERP

- **WHEN** the customer returned by the ERP does not match the ERP contract and an order is checked
- **THEN** the result is `allowed=false` with `reason=ERP_UNAVAILABLE`

#### Scenario: Invalid receivable from the ERP

- **WHEN** one of the customer's receivables from the ERP does not match the ERP contract and an order is checked
- **THEN** the result is `allowed=false` with `reason=ERP_UNAVAILABLE`

### Requirement: Blocks are returned, not thrown

The system SHALL return every block as a result with `allowed=false` and its reason, never as a thrown error, so the caller decides the HTTP answer.

#### Scenario: Caller receives a result for every block

- **WHEN** an order is checked and is blocked for any reason
- **THEN** the check resolves with `allowed=false` and a reason instead of rejecting

### Requirement: An unknown order is a caller error

The system MUST reject a check of an order that does not exist with an order-not-found error, because it is not a credit decision.

#### Scenario: Unknown order

- **WHEN** an order id that does not exist is checked
- **THEN** the check rejects with an order-not-found error
- **AND** the ERP is not called
