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
the stored data. A refresh that stores the customer together with its
receivables confirms both at the time of the refresh, so `lastUpdatedAt` is the
refresh time. When the ERP returns an older customer version than the stored
one, the stored customer is kept, the refresh confirms nothing, and
`lastUpdatedAt` keeps its previous value. Errors SHALL use RFC 9457 Problem
Details.

#### Scenario: ERP returns an older customer version

- **WHEN** the stored customer has a newer ERP update time than the one the ERP returns and the refresh is requested
- **THEN** the response is 200 with the stored customer and the `lastUpdatedAt` it had before the refresh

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
Problem Details carrying `lastUpdatedAt` as a UTC ISO 8601 date-time, and MUST
NOT change the stored customer or receivables. That `lastUpdatedAt` SHALL be
read after the failed ERP call, with the rule of the customer detail, so it is
the value `GET /customers/:code` answers at that moment, also when a
synchronization finished while the refresh was waiting for the ERP. The 503
body SHALL match the published contract of the route.

#### Scenario: ERP does not answer

- **WHEN** an authorized caller requests the refresh and the ERP cannot be reached after the client's retries
- **THEN** the response is 503 Problem Details with `lastUpdatedAt` of the stored data
- **AND** the stored customer and receivables are unchanged

#### Scenario: ERP usage limit reached

- **WHEN** an authorized caller requests the refresh and the ERP reports that its usage limit is reached
- **THEN** the response is the same 503 Problem Details with `lastUpdatedAt`

#### Scenario: Synchronization finished while the refresh waited

- **WHEN** an authorized caller requests the refresh, a customer and receivable synchronization finishes cleanly at 2026-12-02T12:00:00Z while the ERP call is pending, and the ERP then cannot be reached
- **THEN** the response is 503 Problem Details with `lastUpdatedAt` 2026-12-02T12:00:00.000Z
- **AND** a following `GET /customers/:code` returns the same `lastUpdatedAt`

#### Scenario: Untrusted ERP data

- **WHEN** an authorized caller requests the refresh and the ERP returns a receivable that fails validation
- **THEN** the response is 503 Problem Details with `lastUpdatedAt` and the stored data is unchanged

### Requirement: Customer detail reports when its data was last confirmed

`GET /customers/:code` and a successful refresh SHALL return `lastUpdatedAt` as a
UTC ISO 8601 date-time: the time both the customer record and its receivables
were last confirmed with the ERP. It SHALL be the latest of:

- the last refresh of this customer that stored the customer together with its
  receivables;
- the earlier of the last clean customer synchronization and the last clean
  receivable synchronization, where a clean synchronization succeeded and
  rejected no record.

A synchronization that stores only the customer record MUST NOT advance it, and
a synchronization that rejected any record MUST NOT count as a confirmation.
When there is no such refresh and no clean synchronization of both entities, it
SHALL be the time the customer was last stored.

#### Scenario: Synchronization newer than the customer row

- **WHEN** the customer was last stored on 2026-11-25T10:00:00Z and the customer and receivable synchronizations last succeeded cleanly at 2026-12-02T12:00:00Z and 2026-12-02T12:01:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T12:00:00.000Z

#### Scenario: Customer refreshed after the last synchronization

- **WHEN** the customer was refreshed at 2026-12-02T13:30:00Z and both synchronizations last succeeded cleanly at 2026-12-02T12:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T13:30:00.000Z

#### Scenario: Receivable synchronization behind

- **WHEN** the customer synchronization last succeeded cleanly at 2026-12-02T12:00:00Z, the receivable synchronization last succeeded cleanly at 2026-12-01T09:00:00Z, and the customer was last stored on 2026-11-25T10:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-01T09:00:00.000Z

#### Scenario: Customer-only synchronization does not advance the time

- **WHEN** the customer synchronization stored the customer at 2026-12-02T14:00:00Z and succeeded cleanly at 2026-12-02T14:00:00Z, while the receivable synchronization last succeeded cleanly at 2026-12-02T12:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T12:00:00.000Z

#### Scenario: Synchronization with rejected records does not confirm

- **WHEN** the customer synchronization last succeeded cleanly at 2026-12-02T12:00:00Z, the receivable synchronization succeeded at 2026-12-02T13:00:00Z with one rejected record, and the previous clean receivable synchronization finished at 2026-12-02T11:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-12-02T11:00:00.000Z

#### Scenario: No confirmation yet

- **WHEN** the customer was never refreshed, no clean customer or receivable synchronization exists, and the customer was last stored on 2026-11-25T10:00:00Z
- **THEN** `GET /customers/:code` returns `lastUpdatedAt` 2026-11-25T10:00:00.000Z
