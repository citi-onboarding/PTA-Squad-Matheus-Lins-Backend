## ADDED Requirements

### Requirement: Restrict administrative account endpoints

The API SHALL require an active Bearer session with role `ADMIN` for `GET /users`, `POST /users`, and `PATCH /users/:id`. For account writes, the API SHALL authenticate and authorize the caller before parsing the JSON body. Authentication and authorization failures SHALL use Problem Details (F01, US-001, RN-08).

#### Scenario: Reject requests without a valid session

- **GIVEN** a request with an absent, unknown, expired, or revoked Bearer session
- **WHEN** it calls any administrative account endpoint
- **THEN** it receives HTTP 401

#### Scenario: Reject every authenticated non-administrator role

- **GIVEN** a valid session for a `SELLER`, `MANAGER`, or `FINANCE` user
- **WHEN** it calls any administrative account endpoint
- **THEN** it receives HTTP 403 without account data or changes

#### Scenario: Authorize account writes before rejecting malformed JSON

- **WHEN** a caller sends malformed JSON to `POST /users` or `PATCH /users/:id`
- **THEN** the API returns Problem Details with HTTP 401 for an absent or invalid session, HTTP 403 for an authenticated non-administrator, or HTTP 400 for an authenticated administrator
- **AND** the response and logs exclude the raw body, credentials, and internal diagnostics, and the request makes no account change or session revocation

### Requirement: Provision accounts with unique login emails

`POST /users` SHALL accept a nonblank string `name` without U+0000, a valid `email`, a supported `role` (`SELLER`, `MANAGER`, `FINANCE`, or `ADMIN`), a string `password` of at least eight characters, and an optional nullable string `sellerCode` subject to the portfolio requirement. It SHALL trim and lowercase the email before validation and storage and SHALL use literal equality for the normalized identity, including comparisons to legacy mixed-case addresses. It SHALL reject an existing equivalent login email with HTTP 409, including concurrent requests. The endpoint SHALL return HTTP 201 with the public administrative account on success (F01, US-001, RN-08).

#### Scenario: Create a user with a normalized email

- **GIVEN** an administrator and an unused email sent with uppercase letters and surrounding whitespace
- **WHEN** the administrator submits valid account data
- **THEN** the API returns HTTP 201 with the generated ID, name, normalized email, role, and seller code or null as applicable

#### Scenario: Reject an already registered login identity

- **GIVEN** an existing account with an email equivalent under the login comparison, including an existing mixed-case email
- **WHEN** an administrator attempts to create another account with that identity
- **THEN** the API returns HTTP 409 Problem Details and no account is created

#### Scenario: Provision distinct email identities with literal special characters

- **GIVEN** an administrator and unused, distinct email addresses with valid local-part characters such as `_` and `+`
- **WHEN** the administrator creates an account for each address
- **THEN** each request returns HTTP 201 and each account retains its own normalized email

#### Scenario: Reject concurrent duplicate creates

- **GIVEN** an unused email
- **WHEN** two valid create requests with equivalent forms of the email run concurrently
- **THEN** one returns HTTP 201 and the other HTTP 409, and exactly one account can be found under that login identity

#### Scenario: Reject invalid create fields

- **WHEN** an administrator posts a missing or blank name, an invalid email, an unsupported role, or a missing, non-string, or shorter-than-eight-character password
- **THEN** the API returns HTTP 400 Problem Details and creates no account

#### Scenario: Validate names consistently when creating and updating accounts

- **WHEN** an administrator creates or updates an account with a name containing U+0000
- **THEN** the API returns HTTP 400 Problem Details without creating an account, changing an existing account, or revoking its sessions
- **AND** a valid name containing accented characters is accepted and preserved on creation and update

### Requirement: Preserve normalized identities when seeding initial accounts

The official account seed SHALL use literal equality for normalized login identities. It SHALL preserve the existing account when exactly one account matches the seed identity. If multiple existing accounts match a seed identity, it SHALL stop with a generic conflict error that omits account data and leave the accounts unchanged (F01, US-001, RN-08, RN-14).

#### Scenario: Preserve an existing mixed-case account

- **GIVEN** a seed identity already has one matching account stored with mixed-case email
- **WHEN** the official seed runs and is run again
- **THEN** the existing account retains its ID, email, profile, and credentials, and no duplicate identity is created
- **AND** the seed still creates the other missing initial accounts

#### Scenario: Report ambiguous existing seed identities safely

- **GIVEN** two existing accounts are equivalent to the same seed identity under the normalized comparison
- **WHEN** the official seed runs
- **THEN** it reports a generic conflict without account data and leaves the existing accounts unchanged

### Requirement: Enforce seller portfolios on create and update

An account whose resulting role is `SELLER` SHALL have a nonblank code equal to a seller code on a stored customer. The API SHALL return HTTP 400 for a missing, null, or blank effective seller code and HTTP 422 with an explanation that the seller code does not exist for a nonblank code with no exact match. A nonblank seller code containing U+0000 SHALL return the same HTTP 422 without sending the value to PostgreSQL. If the resulting role is a non-seller role, an explicitly supplied non-null seller code SHALL return HTTP 400. A successful non-seller write SHALL leave the association null, including transitions from `SELLER`. Seller authorization SHALL use the user's assigned portfolio under the existing rules (F01, US-001, RN-08).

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

#### Scenario: Reject a code containing U+0000 before querying the portfolio

- **WHEN** an administrator creates or updates a seller with a nonblank code containing U+0000
- **THEN** the API returns HTTP 422 Problem Details for a missing portfolio code and omits the invalid value
- **AND** the API sends no portfolio query with that value, changes no account, and revokes no session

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

`GET /users` SHALL return HTTP 200 with `{ items }`, containing the accounts ordered with active accounts first, then by `name` ascending under the database collation, with `id` ascending for ties. An optional `status` query parameter SHALL filter the list: `active`, `inactive`, or `all` (the default); any other value SHALL receive HTTP 400 Problem Details. The public account used by list, create, and update SHALL contain exactly `id`, `name`, `email`, `role`, nullable `sellerCode`, and `active`. Administrative account responses, errors, and request logs SHALL protect passwords, hashes, tokens, personal data in logs, and internal diagnostics (F01, US-001, RN-08, RN-14).

#### Scenario: List users independently of insert order

- **GIVEN** accounts saved out of name order, including two with the same name
- **WHEN** an administrator lists users
- **THEN** the result is HTTP 200 with only the public account fields ordered by name and then ID

#### Scenario: List active accounts first and filter by status

- **GIVEN** active and deactivated accounts whose names interleave
- **WHEN** an administrator lists users without `status`, with `status=active`, and with `status=inactive`
- **THEN** the unfiltered list shows every active account by name before every deactivated account by name, and each filtered list shows only the accounts in that status

#### Scenario: Return an empty collection

- **GIVEN** an empty account read result for an authorized request
- **WHEN** the administrator lists users
- **THEN** the response is HTTP 200 with `items: []`

#### Scenario: Protect credentials in successful and failed requests

- **WHEN** administrative account requests succeed, fail validation, or encounter an internal error
- **THEN** no response includes a password, password hash, token, or internal diagnostic
- **AND** request logs exclude bodies, credentials, and personal data and retain request correlation and status

### Requirement: Apply explicit partial account updates

`PATCH /users/:id` SHALL accept a positive integer user ID and a nonempty JSON object containing only `name`, `email`, `role`, `sellerCode`, `active`, and `password`. Editable values follow the create validation, including the eight-character minimum for a supplied password; a new `email` SHALL be trimmed and lowercased as at sign-in, and an email already used by another account SHALL receive HTTP 409 with no change. A successful request SHALL return HTTP 200 with the updated public account. It SHALL preserve omitted values, subject to the seller portfolio invariant, and SHALL change the password only when explicitly supplied. The API SHALL reject a missing account with HTTP 404 and reject self-demotion from `ADMIN` or self-deactivation with HTTP 422 Problem Details and a safe explanation. A rejected update SHALL make no partial change (F01, US-001, RN-08).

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
- **THEN** the API returns HTTP 422 Problem Details, the account retains its existing fields, and its sessions remain usable

#### Scenario: Change the login email of a test account

- **GIVEN** a seller test account with a portfolio and an open session
- **WHEN** an administrator patches it with the real seller's email in mixed case with surrounding spaces and a new password
- **THEN** the account keeps its ID and seller code, stores the email trimmed and lowercased, the open session receives HTTP 401, the new email signs in with the new password and sees the same portfolio, and the old email no longer signs in

#### Scenario: Reject an email used by another account

- **WHEN** an administrator patches an account with an email that another account already uses, in any capitalization
- **THEN** the API returns HTTP 409 Problem Details and makes no change to the account or its sessions

### Requirement: Deactivate and reactivate accounts instead of deleting them

Every account SHALL have `active`, true by default and true for every account that existed before the field. `PATCH /users/:id` with `active: false` SHALL deactivate the account and revoke its sessions in the same transaction; `active: true` SHALL reactivate it with its current password, role, and seller code. A deactivated account SHALL stay listed and keep its history. An administrator SHALL NOT deactivate their own account (F01, US-001, RN-08).

#### Scenario: Deactivate an account

- **GIVEN** a seller with open sessions
- **WHEN** an administrator patches the seller with `active: false`
- **THEN** the response is HTTP 200 with `active: false`, the seller's sessions receive HTTP 401, and the account is still listed

#### Scenario: Reactivate an account

- **GIVEN** a deactivated seller
- **WHEN** an administrator patches the seller with `active: true`
- **THEN** the seller signs in with the same password and sees the same portfolio

#### Scenario: Refuse self-deactivation

- **WHEN** an administrator patches their own account with `active: false`
- **THEN** the API returns HTTP 422 Problem Details with the reason, and the account and its sessions are unchanged
