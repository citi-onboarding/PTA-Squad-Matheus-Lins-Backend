## Purpose

Lets the commercial manager store the supply contracts she confirmed and see
every contract with its notice deadline and notice state, so she decides in time
whether to renew (F21, US-021, EP-09, RN-08, RN-11).

## ADDED Requirements

### Requirement: Only the manager reaches the contract routes

`POST /contracts`, `GET /contracts`, and `GET /contracts/:id` MUST require a
valid bearer session and the MANAGER role (RN-08). Without a valid session the
response MUST be 401; for sellers, finance, and administrators it MUST be 403
with the detail "Você não tem acesso a esta página". A refused request MUST NOT
store or return any contract. Errors SHALL use RFC 9457 Problem Details.

#### Scenario: No session

- **WHEN** any contract route is called without a valid bearer session
- **THEN** the response is 401 Problem Details

#### Scenario: Roles other than the manager are refused

- **WHEN** a SELLER, FINANCE, or ADMIN user calls any contract route
- **THEN** the response is 403 Problem Details with the detail "Você não tem acesso a esta página"
- **AND** a refused `POST /contracts` stores nothing

### Requirement: The manager stores a confirmed contract

`POST /contracts` SHALL store a contract with `number`, `customerCode`,
`startDate`, `endDate`, `noticeDays`, `autoRenewal`, `paymentTermDays`,
`minimumMonthlyVolumeCents`, `hasAmendment`, and an optional `documentId`, and
answer 201 with the stored contract. The rules are:

- `number`: text, trimmed, 1 to 50 characters, unique among stored contracts
  (exact comparison after trimming).
- `customerCode`: trimmed, 1 to 20 characters, a stored customer.
- `startDate` and `endDate`: calendar dates `YYYY-MM-DD`; `endDate` MUST NOT be
  before `startDate`.
- `noticeDays`: integer from 0 to 3650.
- `autoRenewal` and `hasAmendment`: booleans.
- `paymentTermDays`: 1 to 12 integers from 1 to 365, strictly ascending.
- `minimumMonthlyVolumeCents`: integer cents from 0 to 2147483647.
- `documentId`: positive integer or null; omitted means null.

The answer SHALL carry `id`, every stored field, the customer's legal name as
`customerName`, `noticeDeadline`, `status`, `createdBy` (the session user's id
and name), and `createdAt` (UTC ISO 8601 date-time). A repeated number MUST
answer 409, an unknown customer 404, and an invalid body 400; none of them
stores anything.

#### Scenario: Contract stored with its notice deadline

- **WHEN** the manager posts contract CF-2027-001 for a stored customer, ending on 2027-03-31 with 60 days of notice
- **THEN** the response is 201 with the contract, its customer name, `noticeDeadline` 2027-01-30, its state, and the manager as `createdBy`

#### Scenario: Optional document id

- **WHEN** the manager posts a valid contract without `documentId`
- **THEN** the stored contract has `documentId` null

#### Scenario: Repeated contract number

- **WHEN** the manager posts a contract whose number, after trimming, equals a stored contract's number
- **THEN** the response is 409 Problem Details and the stored contracts do not change

#### Scenario: End date before the start date

- **WHEN** the manager posts a contract with `endDate` 2026-01-14 and `startDate` 2026-01-15
- **THEN** the response is 400 Problem Details and nothing is stored

#### Scenario: Same start and end date

- **WHEN** the manager posts a contract whose `startDate` equals its `endDate`
- **THEN** the response is 201

#### Scenario: Invalid fields

- **WHEN** the manager posts a contract with a negative `noticeDays`, an impossible date such as 2026-02-30, payment terms that are not strictly ascending, a fractional amount in cents, or a missing required field
- **THEN** the response is 400 Problem Details and nothing is stored

#### Scenario: Unknown customer

- **WHEN** the manager posts a contract whose customer code is not stored
- **THEN** the response is 404 Problem Details and nothing is stored

### Requirement: Notice deadline and state are calculated on every read

Every contract answer SHALL carry `noticeDeadline`, the calendar date
`endDate − noticeDays` (RN-11), and `status`, calculated at the moment of the
request from today's calendar date in America/Recife:

- `EXPIRED` when `endDate` is before today;
- otherwise `NOTICE_OVERDUE` when `noticeDeadline` is before today;
- otherwise `NOTICE_DUE` when `noticeDeadline` is at most 30 days after today;
- otherwise `ON_TIME`.

The 30-day period SHALL be the same for every customer. A deadline of today
SHALL be `NOTICE_DUE`, and an end date of today SHALL NOT be `EXPIRED`.

#### Scenario: More than 30 days to the deadline

- **WHEN** today in Recife is 2026-12-03 and a contract's notice deadline is 2027-01-10
- **THEN** its state is `ON_TIME`

#### Scenario: Deadline within 30 days

- **WHEN** today in Recife is 2026-12-03 and a contract's notice deadline is 2026-12-20
- **THEN** its state is `NOTICE_DUE` with `noticeDeadline` 2026-12-20

#### Scenario: Deadline passed during the term

- **WHEN** today in Recife is 2026-12-03, a contract's notice deadline is 2026-12-01, and its end date is 2026-12-31
- **THEN** its state is `NOTICE_OVERDUE`

#### Scenario: Term ended

- **WHEN** today in Recife is 2026-12-03 and a contract's end date is 2026-11-30
- **THEN** its state is `EXPIRED`

#### Scenario: Exactly 30 and 31 days to the deadline

- **WHEN** today in Recife is 2026-12-03 and two contracts have notice deadlines 2027-01-02 and 2027-01-03
- **THEN** the first is `NOTICE_DUE` and the second is `ON_TIME`

#### Scenario: Deadline today

- **WHEN** today in Recife is 2026-12-03 and a contract's notice deadline is 2026-12-03
- **THEN** its state is `NOTICE_DUE`

#### Scenario: Term ends today

- **WHEN** today in Recife is 2026-12-03 and a contract's end date is 2026-12-03 with a notice deadline in the past
- **THEN** its state is `NOTICE_OVERDUE`, not `EXPIRED`

#### Scenario: Today follows the Recife calendar

- **WHEN** the request is made at 2026-12-04T01:30:00Z, which is 2026-12-03 22:30 in Recife, and a contract's end date is 2026-12-03
- **THEN** its state is not `EXPIRED`

### Requirement: The manager lists contracts by the closest notice deadline

`GET /contracts` SHALL answer 200 with `items`, every stored contract with the
fields of the contract answer, sorted by `noticeDeadline` ascending and then by
`number` ascending. The optional `status` filter SHALL accept one of `ON_TIME`,
`NOTICE_DUE`, `NOTICE_OVERDUE`, and `EXPIRED` and return only contracts in that
state; the optional `customerCode` filter SHALL return only that customer's
contracts. An unknown filter value MUST answer 400. No matching contract SHALL
answer 200 with an empty list.

#### Scenario: The 6 sample contracts

- **WHEN** today in Recife is 2026-12-03, the 6 sample contracts are stored (CF-2025-011, CF-2025-014, CF-2025-019, CF-2026-002, CF-2026-005, and CF-2025-016 with its first amendment), and the manager lists contracts
- **THEN** they return in the order CF-2025-011 (`EXPIRED`, deadline 2026-10-01), CF-2025-014 (`EXPIRED`, 2026-10-31), CF-2025-019 (`NOTICE_OVERDUE`, 2026-11-24), CF-2026-002 (`NOTICE_DUE`, 2026-12-15), CF-2026-005 (`NOTICE_DUE`, 2026-12-30), and CF-2025-016 (`ON_TIME`, 2027-04-15)

#### Scenario: Filter by state

- **WHEN** the manager lists contracts with `status=NOTICE_DUE`
- **THEN** only contracts whose state is `NOTICE_DUE` return, in deadline order

#### Scenario: Filter by customer

- **WHEN** the manager lists contracts with a customer code
- **THEN** only that customer's contracts return

#### Scenario: Invalid state filter

- **WHEN** the manager lists contracts with `status=LATE`
- **THEN** the response is 400 Problem Details

#### Scenario: No contract

- **WHEN** no contract matches the request
- **THEN** the response is 200 with `items: []`

### Requirement: The manager reads one contract

`GET /contracts/:id` SHALL answer 200 with the contract answer of that id. An id
that is not a positive integer MUST answer 400, and an unknown id 404.

#### Scenario: Stored contract

- **WHEN** the manager reads a stored contract by its id
- **THEN** the response is 200 with its fields, notice deadline, and state

#### Scenario: Unknown contract

- **WHEN** the manager reads an id with no stored contract
- **THEN** the response is 404 Problem Details

#### Scenario: Invalid id

- **WHEN** the manager reads the id `abc` or `0`
- **THEN** the response is 400 Problem Details
