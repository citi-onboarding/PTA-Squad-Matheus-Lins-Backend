## ADDED Requirements

### Requirement: Serve administrator ERP synchronization history

The API SHALL expose `GET /sync/runs` only to a valid Bearer session with the `ADMIN` role. It SHALL read stored `ERP_SYNC` runs of every entity and result without initiating an ERP call, a synchronization run, or a historical load. It SHALL leave the contract and behavior of `GET /sync/status` intact, including access for all signed-in roles and the latest attempt and successful-run data (F01, US-001, RN-08, RN-14 and F02, US-002, RN-15).

#### Scenario: Authenticate and authorize history requests

- **WHEN** a caller requests history with no valid session or with a valid `SELLER`, `MANAGER`, or `FINANCE` session
- **THEN** the API returns HTTP 401 or HTTP 403 Problem Details, respectively

#### Scenario: Read ERP history only without performing synchronization

- **GIVEN** ERP and historical load runs persisted in the same run history
- **WHEN** an administrator requests history
- **THEN** the API returns only stored ERP runs and performs no ERP calls, synchronization, historical load, or sync run writes

#### Scenario: Keep synchronization status available to every signed-in role

- **GIVEN** a completed success followed by a failure or a running attempt for an entity
- **WHEN** each existing signed-in role requests `GET /sync/status`
- **THEN** the pre-existing response shape, last success, last attempt, and last result are preserved
- **AND** a caller without an active session still receives HTTP 401

### Requirement: Paginate synchronization history with deterministic ordering

The history endpoint SHALL accept an optional single positive decimal integer `page` starting at 1, defaulting to 1. Values SHALL be representable as safe integers, and unsupported query parameters or invalid values SHALL return HTTP 400 Problem Details. The endpoint SHALL return HTTP 200 with `{ items, page, pageSize, totalItems }`, with `pageSize` fixed at 50 and `totalItems` counting all eligible ERP runs. It SHALL order runs by `startedAt` descending and then `id` descending. Pages beyond the end SHALL return an empty `items` array with the requested page and the same metadata for an unchanged dataset.

#### Scenario: Return first and subsequent pages

- **GIVEN** 51 ERP runs with tied start times across the page boundary and one interleaved historical load run
- **WHEN** an administrator requests history without `page` and then with `page=2`
- **THEN** page 1 contains 50 items, page 2 contains one, both report `pageSize: 50` and `totalItems: 51`, and the tied runs are ordered by descending ID without duplication

#### Scenario: Return an empty page successfully

- **GIVEN** an empty ERP history or a requested page beyond the last eligible run
- **WHEN** an administrator requests that page
- **THEN** the response is HTTP 200 with empty `items`, the requested page, `pageSize: 50`, and the eligible total

#### Scenario: Reject invalid pagination parameters

- **WHEN** an administrator supplies a blank, zero, negative, noninteger, nondecimal, oversized, or repeated `page` value or a client-defined page size
- **THEN** the API returns HTTP 400 Problem Details

### Requirement: Project run outcomes and safe failure descriptions

Each history item SHALL contain exactly `type`, `entity`, `startedAt`, `finishedAt`, `result`, `itemsRead`, `itemsRejected`, and `error`. The type SHALL be `ERP_SYNC`. The result SHALL use the existing `RUNNING`, `SUCCESS`, or `FAILURE` values. Timestamps SHALL be ISO 8601 UTC strings, with a null finish for an unfinished run, and counts SHALL be the stored integers. The `error` field SHALL be null when no error is present or a safe summary of a failure. The API SHALL never expose raw stored diagnostics, credentials, personal data, or ERP payloads (RN-14).

#### Scenario: Project running, successful, and failed runs

- **GIVEN** stored running, successful, and failed ERP runs
- **WHEN** an administrator requests history
- **THEN** items contain the documented fields and counters, the running item has a null finish, and a run without a stored error returns a null error

#### Scenario: Return a known safe reason and mask unexpected failure text

- **GIVEN** one ERP failure due to rate limiting and another containing unexpected sensitive text
- **WHEN** an administrator requests history
- **THEN** the former reports `rate limited` and the latter reports a generic safe failure without any original sensitive text
