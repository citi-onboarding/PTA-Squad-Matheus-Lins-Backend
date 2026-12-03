## Purpose

Lets sellers, managers, and finance users confirm a customer's data and
available limit against the ERP at that moment, and always tells them when the
customer data shown was last confirmed with the ERP (F03, US-003, RN-01, RN-08,
RN-15).

## ADDED Requirements

### Requirement: Refresh one customer from the ERP on demand

`POST /customers/:code/refresh` SHALL require a valid bearer session and the
customer portfolio rule of the customer detail: SELLER only for customers whose
seller code equals the session's seller code, MANAGER and FINANCE for every
portfolio, and 403 for other roles and for sellers without a seller code. For an
authorized, stored customer it SHALL read the customer record and the customer's
receivables from the ERP, store them without replacing newer stored ERP data,
and answer 200 with the same fields as `GET /customers/:code`, recalculated from
the stored data, with `lastUpdatedAt` equal to the time the refresh stored the
customer, which is the time of the refresh. When the ERP returns an older
version than the stored one, the stored data is kept and `lastUpdatedAt` keeps
the time that data was stored. Errors
SHALL use RFC 9457 Problem Details.

#### Scenario: Seller refreshes a customer of their portfolio

- **WHEN** a SELLER requests the refresh of a stored customer of their portfolio and the ERP answers
- **THEN** the response is 200 with the customer detail fields and `lastUpdatedAt` equal to the refresh time

#### Scenario: Refreshed debt changes the available limit

- **WHEN** the ERP reports an unpaid receivable of the customer that was not stored and the refresh is requested
- **THEN** the response's available limit, open amount, and overdue receivables include that receivable
- **AND** a following `GET /customers/:code` returns the same amounts

#### Scenario: Refreshed status is returned

- **WHEN** the ERP reports the customer as BLOCKED while the stored status is ACTIVE and the refresh is requested
- **THEN** the response carries status BLOCKED

#### Scenario: ERP moved the customer to another portfolio

- **WHEN** a SELLER requests the refresh of a customer of their portfolio and the ERP now assigns that customer to a different seller
- **THEN** the new assignment is stored and the response is 403 Problem Details without customer fields

#### Scenario: Manager and finance refresh any portfolio

- **WHEN** a MANAGER or FINANCE user requests the refresh of a customer assigned to any seller and the ERP answers
- **THEN** the response is 200

#### Scenario: Seller cannot refresh another portfolio

- **WHEN** a SELLER requests the refresh of a stored customer assigned to a different seller
- **THEN** the response is 403 Problem Details without customer fields
- **AND** the ERP is not called

#### Scenario: Roles without customer access are refused

- **WHEN** ADMIN or a SELLER without a seller code requests the refresh
- **THEN** the response is 403 Problem Details and the ERP is not called

#### Scenario: Unknown customer

- **WHEN** an authorized caller requests the refresh of a code that is not stored
- **THEN** the response is 404 Problem Details and the ERP is not called

#### Scenario: Customer missing from the ERP

- **WHEN** an authorized caller requests the refresh of a stored customer and the ERP reports that the customer does not exist
- **THEN** the response is 404 Problem Details and the stored customer does not change

#### Scenario: Invalid session

- **WHEN** the refresh is requested without a valid bearer session
- **THEN** the response is 401 Problem Details

#### Scenario: Blank code

- **WHEN** an authorized caller requests the refresh of a code made of encoded whitespace
- **THEN** the response is 400 Problem Details

### Requirement: Refresh failures keep the stored data and report its time

When the ERP does not answer, answers with data that cannot be trusted, or
reports that its usage limit is reached (RN-15), the refresh SHALL answer 503
Problem Details carrying `lastUpdatedAt` of the stored customer data, as a UTC
ISO 8601 date-time, and MUST NOT change the stored customer or receivables.

#### Scenario: ERP does not answer

- **WHEN** an authorized caller requests the refresh and the ERP cannot be reached after the client's retries
- **THEN** the response is 503 Problem Details with `lastUpdatedAt` of the stored data
- **AND** the stored customer and receivables are unchanged

#### Scenario: ERP usage limit reached

- **WHEN** an authorized caller requests the refresh and the ERP reports that its usage limit is reached
- **THEN** the response is the same 503 Problem Details with `lastUpdatedAt`

#### Scenario: Untrusted ERP data

- **WHEN** an authorized caller requests the refresh and the ERP returns a receivable that fails validation
- **THEN** the response is 503 Problem Details with `lastUpdatedAt` and the stored data is unchanged

### Requirement: Customer detail reports when its data was last confirmed

`GET /customers/:code` and a successful refresh SHALL return `lastUpdatedAt` as a
UTC ISO 8601 date-time. It SHALL be the latest of: the time the customer was last
stored from the ERP, and the time both the customer and the receivable
synchronizations last succeeded (the earlier of those two). When neither
synchronization has ever succeeded, it SHALL be the time the customer was last
stored.

#### Scenario: Synchronization newer than the customer row

- **WHEN** the customer was last stored on 2026-11-25T10:00:00Z and the customer and receivable synchronizations last succeeded at 2026-12-02T12:00:00Z and 2026-12-02T12:01:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T12:00:00.000Z

#### Scenario: Customer refreshed after the last synchronization

- **WHEN** the customer was refreshed at 2026-12-02T13:30:00Z and both synchronizations last succeeded at 2026-12-02T12:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T13:30:00.000Z

#### Scenario: Receivable synchronization behind

- **WHEN** the customer synchronization last succeeded at 2026-12-02T12:00:00Z, the receivable synchronization last succeeded at 2026-12-01T09:00:00Z, and the customer was last stored on 2026-11-25T10:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-01T09:00:00.000Z

#### Scenario: No successful synchronization yet

- **WHEN** no customer or receivable synchronization has succeeded and the customer was last stored on 2026-11-25T10:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-11-25T10:00:00.000Z
