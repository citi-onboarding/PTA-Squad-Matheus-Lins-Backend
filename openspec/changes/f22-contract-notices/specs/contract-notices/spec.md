## Purpose

Lets the commercial manager see the supply contracts whose renewal notice is due
or overdue, and record who handled each notice and when, so no notice deadline
passes unnoticed (F22, US-022, RN-11).

## ADDED Requirements

### Requirement: Only the manager reaches the notice routes

`GET /contract-notices` and `POST /contract-notices/:contractId/handled` MUST
require a valid bearer session and the MANAGER role (RN-08):

- without a valid session the response MUST be 401;
- for sellers, finance and administrators it MUST be 403 with the detail
  "Você não tem acesso a esta página";
- a refused request MUST NOT store a handling or return a notice.

Errors SHALL use RFC 9457 Problem Details.

#### Scenario: No session

- **WHEN** either notice route is called without a valid bearer session
- **THEN** the response is 401 Problem Details

#### Scenario: Roles other than the manager are refused

- **WHEN** a SELLER, FINANCE, or ADMIN user calls either notice route
- **THEN** the response is 403 Problem Details with the detail "Você não tem acesso a esta página"
- **AND** a refused `POST` stores no handling

### Requirement: The queue lists the notices to send

`GET /contract-notices` SHALL answer 200 with
`{ items: [{ contractId, number, customerCode, customerName, endDate, noticeDeadline, status }] }`.

- **Membership:** every stored contract whose state on the Recife calendar
  date is `NOTICE_DUE` or `NOTICE_OVERDUE` belongs to the queue, unless it has
  a handling for its current notice deadline. The state and the deadline SHALL
  be those of `GET /contracts` (#21): `noticeDeadline = endDate − noticeDays`;
  `NOTICE_DUE` from 30 to 0 days before the deadline; `NOTICE_OVERDUE` after
  the deadline and on or before the end date.
- **Exclusions:** contracts `ON_TIME` or `EXPIRED` SHALL never be listed.
- **Format:** the dates are `YYYY-MM-DD`.
- **Order:** by `noticeDeadline` ascending, then by `number`.

#### Scenario: Notice due in 20 days

- **WHEN** today is 2026-12-09 and a contract's notice deadline is 2026-12-29
- **THEN** the queue lists it with status `NOTICE_DUE` and noticeDeadline `2026-12-29`

#### Scenario: Borders of the notice window

- **WHEN** today is 2026-12-09 and three contracts have notice deadlines 31, 30 and 0 days away
- **THEN** the 31-day contract is absent
- **AND** the 30-day and 0-day contracts are listed with status `NOTICE_DUE`

#### Scenario: Overdue notice

- **WHEN** a contract's notice deadline was yesterday and its end date is after today
- **THEN** the queue lists it with status `NOTICE_OVERDUE`

#### Scenario: On time and expired contracts stay out

- **WHEN** one contract is `ON_TIME` and another `EXPIRED`
- **THEN** neither is listed, and with no other contract the items are empty

#### Scenario: Closest deadline first

- **WHEN** the queue holds contracts with deadlines 2026-12-20 (number B), 2026-12-05 (number C) and 2026-12-20 (number A)
- **THEN** the order is C, A, B

### Requirement: The manager marks a notice as handled

`POST /contract-notices/:contractId/handled` with an optional `note` SHALL
record a handling for the contract's current notice deadline. It SHALL answer
201 with `{ handledBy: { id, name }, handledAt }`, where `handledBy` is the
manager and `handledAt` the ISO instant of the request.

- **Body:** optional; when sent it SHALL be a JSON object, and the published
  contract SHALL describe it as an object.
- **Note:** a note made only of spaces SHALL be stored as no note. A note over
  500 characters SHALL be refused with 400.
- **Errors:**
  - 400 for a contract id that is not a positive integer;
  - 404 for an unknown contract;
  - 409 when the current deadline already has a handling, or when the contract
    is `ON_TIME` or `EXPIRED`.
- **Refusals:** a refused request SHALL store nothing.
- **After a handling:** the contract SHALL leave the queue.

#### Scenario: Handle with a note

- **WHEN** the manager marks a contract in the queue as handled with the note "Liguei para o cliente"
- **THEN** the response is 201 with her id and name and the handling instant
- **AND** the contract is no longer in the queue

#### Scenario: Handle without a note

- **WHEN** the manager marks a contract in the queue as handled with no body or a blank note
- **THEN** the response is 201 and the handling is stored without a note

#### Scenario: Handling twice

- **WHEN** the manager marks a contract whose current deadline was already handled
- **THEN** the response is 409 Problem Details and no second handling is stored

#### Scenario: Contract outside the queue

- **WHEN** the manager marks a contract that is `ON_TIME` or `EXPIRED`
- **THEN** the response is 409 Problem Details and nothing is stored

#### Scenario: Unknown contract

- **WHEN** the manager marks a contract id that does not exist
- **THEN** the response is 404 Problem Details

#### Scenario: Note too long

- **WHEN** the note has 501 characters
- **THEN** the response is 400 Problem Details and nothing is stored

#### Scenario: Invalid contract id

- **WHEN** the contract id is `abc`, `0`, `-1` or `1.5`
- **THEN** the response is 400 Problem Details

#### Scenario: Body described as an object

- **WHEN** a client reads the published contract of the handling route
- **THEN** it describes the optional body as an object, never as null

#### Scenario: Two handlings at the same time

- **WHEN** two requests handle the same notice deadline at the same time
- **THEN** one answers 201, the other 409, and one handling is stored

### Requirement: A changed deadline brings the notice back

A handling SHALL only cover the notice deadline it was recorded for. When a
contract's notice deadline is no longer the handled one, the contract SHALL
return to the queue whenever its state is `NOTICE_DUE` or `NOTICE_OVERDUE`.

#### Scenario: New deadline after a handling

- **WHEN** a contract was handled for the deadline 2026-12-20 and its deadline is now 2026-12-27
- **THEN** the queue lists it again with noticeDeadline `2026-12-27`

#### Scenario: Handled notice that becomes overdue on the same deadline

- **WHEN** a notice handled for the deadline 2026-12-12 is read on 2026-12-14, with the same deadline
- **THEN** the queue does not list it
