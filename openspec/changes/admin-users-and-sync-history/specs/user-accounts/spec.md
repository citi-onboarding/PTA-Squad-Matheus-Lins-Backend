## ADDED Requirements

### Requirement: Restrict administrative account endpoints

The API SHALL require an active Bearer session with role `ADMIN` for `GET /users`, `POST /users`, and `PATCH /users/:id`. Authentication and authorization failures SHALL use Problem Details (F01, US-001, RN-08).

#### Scenario: Reject requests without a valid session

- **GIVEN** a request with an absent, unknown, expired, or revoked Bearer session
- **WHEN** it calls any administrative account endpoint
- **THEN** it receives HTTP 401

#### Scenario: Reject every authenticated non-administrator role

- **GIVEN** a valid session for a `SELLER`, `MANAGER`, or `FINANCE` user
- **WHEN** it calls any administrative account endpoint
- **THEN** it receives HTTP 403 without account data or changes

### Requirement: Provision accounts with unique login emails

`POST /users` SHALL accept a nonblank string `name`, a valid `email`, a supported `role` (`SELLER`, `MANAGER`, `FINANCE`, or `ADMIN`), a string `password` of at least eight characters, and an optional nullable string `sellerCode` subject to the portfolio requirement. It SHALL trim and lowercase the email before validation and storage and SHALL reject an existing equivalent login email with HTTP 409, including concurrent requests. The endpoint SHALL return HTTP 201 with the public administrative account on success (F01, US-001, RN-08).

#### Scenario: Create a user with a normalized email

- **GIVEN** an administrator and an unused email sent with uppercase letters and surrounding whitespace
- **WHEN** the administrator submits valid account data
- **THEN** the API returns HTTP 201 with the generated ID, name, normalized email, role, and seller code or null as applicable

#### Scenario: Reject an already registered login identity

- **GIVEN** an existing account with an email equivalent under the login comparison, including an existing mixed-case email
- **WHEN** an administrator attempts to create another account with that identity
- **THEN** the API returns HTTP 409 Problem Details and no account is created

#### Scenario: Reject concurrent duplicate creates

- **GIVEN** an unused email
- **WHEN** two valid create requests with equivalent forms of the email run concurrently
- **THEN** one returns HTTP 201 and the other HTTP 409, and exactly one account can be found under that login identity

#### Scenario: Reject invalid create fields

- **WHEN** an administrator posts a missing or blank name, an invalid email, an unsupported role, or a missing, non-string, or shorter-than-eight-character password
- **THEN** the API returns HTTP 400 Problem Details and creates no account

### Requirement: Enforce seller portfolios on create and update

An account whose resulting role is `SELLER` SHALL have a nonblank code equal to a seller code on a stored customer. The API SHALL return HTTP 400 for a missing, null, or blank effective seller code and HTTP 422 with an explanation that the seller code does not exist for a nonblank code with no exact match. If the resulting role is a non-seller role, an explicitly supplied non-null seller code SHALL return HTTP 400. A successful non-seller write SHALL leave the association null, including transitions from `SELLER`. Seller authorization SHALL use the user's assigned portfolio under the existing rules (F01, US-001, RN-08).

#### Scenario: Provision a seller who can sign in and see only the assigned portfolio

- **GIVEN** stored customers assigned to two different seller codes
- **WHEN** an administrator creates a seller with one of the codes and the seller signs in with the initial password
- **THEN** creation returns HTTP 201, sign-in returns HTTP 200, the seller's customer list shows only their own portfolio, and a direct request for another portfolio's customer returns HTTP 403

#### Scenario: Require a code when creating or promoting a seller

- **WHEN** an administrator creates a seller or changes a non-seller to `SELLER` without an effective code, or clears a seller's code while retaining the role
- **THEN** the API returns HTTP 400 Problem Details and makes no account change

#### Scenario: Reject a code missing from customer data

- **GIVEN** a nonblank code with no exact match on a persisted customer
- **WHEN** an administrator creates or updates a seller with that code
- **THEN** the API returns HTTP 422 Problem Details identifying the missing portfolio code as the reason, without echoing its value, and makes no account change

#### Scenario: Set or replace a valid portfolio

- **GIVEN** a non-seller account or an existing seller and a valid different portfolio assignment
- **WHEN** an administrator sets the role to `SELLER` and assigns that code, or updates the seller's code
- **THEN** the API returns HTTP 200 with the new assignment, and after sign-in the seller is limited to the new portfolio

#### Scenario: Clear the old portfolio when leaving the seller role

- **GIVEN** a seller with a valid code
- **WHEN** an administrator changes the role to a non-seller role with the code omitted or explicitly null
- **THEN** the API returns HTTP 200 with the new role and a null seller code

#### Scenario: Reject a non-null code for a non-seller

- **WHEN** an administrator sends a non-null seller code on a create or update whose resulting role is `ADMIN`, `MANAGER`, or `FINANCE`
- **THEN** the API returns HTTP 400 Problem Details and makes no account change

### Requirement: List public administrative accounts in name order

`GET /users` SHALL return HTTP 200 with `{ items }`, containing all accounts ordered by `name` ascending under the database collation, with `id` ascending for ties. The public account used by list, create, and update SHALL contain exactly `id`, `name`, `email`, `role`, and nullable `sellerCode`. Administrative account responses, errors, and request logs SHALL protect passwords, hashes, tokens, personal data in logs, and internal diagnostics (F01, US-001, RN-08, RN-14).

#### Scenario: List users independently of insert order

- **GIVEN** accounts saved out of name order, including two with the same name
- **WHEN** an administrator lists users
- **THEN** the result is HTTP 200 with only the public account fields ordered by name and then ID

#### Scenario: Return an empty collection

- **GIVEN** an empty account read result for an authorized request
- **WHEN** the administrator lists users
- **THEN** the response is HTTP 200 with `items: []`

#### Scenario: Protect credentials in successful and failed requests

- **WHEN** administrative account requests succeed, fail validation, or encounter an internal error
- **THEN** no response includes a password, password hash, token, or internal diagnostic
- **AND** request logs exclude bodies, credentials, and personal data and retain request correlation and status

### Requirement: Apply explicit partial account updates

`PATCH /users/:id` SHALL accept a positive integer user ID and a nonempty JSON object containing only `name`, `role`, `sellerCode`, and `password`. Editable values follow the create validation, including the eight-character minimum for a supplied password. A successful request SHALL return HTTP 200 with the updated public account. It SHALL preserve omitted values, subject to the seller portfolio invariant, and SHALL change the password only when explicitly supplied. The API SHALL reject a missing account with HTTP 404 and reject self-demotion from `ADMIN` with HTTP 403 Problem Details and a safe explanation. A rejected update SHALL make no partial change (F01, US-001, RN-08).

#### Scenario: Edit only the submitted field

- **GIVEN** an account with an existing name, email, role, seller association, and working password
- **WHEN** an administrator submits a new name alone, including when editing their own account
- **THEN** the updated account is returned with HTTP 200 and only the name changes

#### Scenario: Reject invalid update inputs

- **WHEN** an administrator PATCHes with an invalid ID, an empty object, a field outside the editable set, or an invalid editable field value
- **THEN** the API returns HTTP 400 Problem Details and makes no account change

#### Scenario: Update an unknown account

- **WHEN** an administrator sends a valid patch to an unknown positive user ID
- **THEN** the API returns HTTP 404 Problem Details

#### Scenario: Reject self-demotion without partial changes

- **GIVEN** an active administrator
- **WHEN** they patch their own account with a non-`ADMIN` role and other otherwise valid edits
- **THEN** the API returns HTTP 403 Problem Details, the account retains its existing fields, and its sessions remain usable
