## ADDED Requirements

### Requirement: Match normalized login email identities literally

Sign-in SHALL trim and lowercase a submitted email and use literal equality with the normalized stored email to identify the account. Valid special characters in the address SHALL be compared literally, and legacy mixed-case emails SHALL remain usable (F01, US-001, RN-08, RN-14).

#### Scenario: Use only the credentials for the submitted email identity

- **GIVEN** separate accounts whose distinct addresses include valid special characters such as `_` and `+`
- **WHEN** each account signs in with its own email and password
- **THEN** the API returns HTTP 200 with that account's user ID and session
- **AND** submitting either account's password with the other account's address returns HTTP 401 without a session

#### Scenario: Sign in to a legacy mixed-case identity

- **GIVEN** an account with a stored mixed-case email
- **WHEN** the user submits an equivalent address with different capitalization and surrounding whitespace and the correct password
- **THEN** the API returns HTTP 200 for the legacy account

### Requirement: Revoke sessions when administrative changes affect account security

After a successful administrative update, all prior sessions of the affected account SHALL be invalid if its role, seller code, or email effectively changed, it was deactivated, or a password was explicitly set. A password replacement SHALL use a salted one-way hash and the same password verification as sign-in. A replacement equal to the current password SHALL be rejected with HTTP 400 so a successful replacement always invalidates the previous credential. A profile-only update and an assignment that repeats the current role or code without setting a password SHALL preserve sessions. An account update and its required revocation SHALL take effect atomically. An authenticated request that already passed the session check can finish under the existing request lifecycle. Every subsequent authentication with a revoked token SHALL fail with HTTP 401 (F01, US-001, RN-08, RN-14).

#### Scenario: Revoke all sessions after a role or portfolio change

- **GIVEN** a user with multiple active sessions and another user with an active session
- **WHEN** an administrator successfully changes the first user's role or seller code
- **THEN** each previous token of the affected user receives HTTP 401, the other user's session remains valid, and a new sign-in uses the updated permissions

#### Scenario: Preserve sessions for profile edits and unchanged assignments

- **GIVEN** an active session for the affected user
- **WHEN** an administrator updates only the user's name or resubmits the same role or seller code without sending `password`
- **THEN** the existing session remains valid

#### Scenario: Revoke all sessions after replacing a password

- **GIVEN** an administrator with multiple sessions
- **WHEN** they set a different password for their own account
- **THEN** the PATCH succeeds, all their prior tokens including the requesting token subsequently receive HTTP 401, the old password receives HTTP 401 at sign-in, and the new password can sign in

#### Scenario: Reject a password replacement that would retain the old credential

- **GIVEN** a user with an active session and a password of at least eight characters
- **WHEN** an administrator explicitly sets that same password value
- **THEN** the PATCH returns HTTP 400 Problem Details, the credential is unchanged, and the existing session remains usable

#### Scenario: Reject a login racing with a superseding password change

- **GIVEN** a sign-in attempt verified against the previous password before an administrative replacement commits
- **WHEN** the overlapping sign-in and password replacement finish
- **THEN** the old credential yields no usable token after the replacement commits and a later sign-in with the new password succeeds

#### Scenario: Roll back an update whose session revocation fails

- **GIVEN** an account with active sessions and a revocation that fails while applying a security-sensitive update
- **WHEN** an administrator submits that update
- **THEN** the request fails with safe HTTP 500 Problem Details, the account retains its prior values, and its existing sessions remain usable

### Requirement: Deactivated accounts cannot sign in or keep a session

The authentication module SHALL treat a deactivated account, in one place, as unable to sign in and unable to authenticate a session, for the portal and the app alike. Sign-in with a deactivated account's correct email and password SHALL receive the same HTTP 401 as wrong credentials, without revealing that the account exists, and SHALL create no session. A session of an account deactivated after it was opened SHALL receive HTTP 401 on its next request (F01, US-001, RN-08).

#### Scenario: Sign-in of a deactivated account

- **GIVEN** a deactivated account
- **WHEN** it signs in with its correct email and password
- **THEN** the API returns the same HTTP 401 Problem Details as for a wrong password, and no session is created

#### Scenario: Session opened before the deactivation

- **GIVEN** a session opened while the account was active
- **WHEN** the account is deactivated and the session makes its next request
- **THEN** the request receives HTTP 401
