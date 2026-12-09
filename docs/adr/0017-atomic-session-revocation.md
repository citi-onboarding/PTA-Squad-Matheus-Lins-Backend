---
title: ADR-0017
status: proposed
date: 2026-12-06
owners: [Eduardo Feliciano Santos Rocha]
tags: [f01, us-001, rn-08, rn-14, auth, sessions]
supersedes: null
superseded_by: null
---

# 0017: Revoke sessions atomically with administrative account changes

## Context

Sprint 3 task #28 lets administrators change existing users' role, seller portfolio, and password. F01 (US-001, RN-08, RN-14) requires later requests to respect those changes. Sign-in verifies the password outside the database transaction. Without coordination between session issuance and administrative writes, an overlapping sign-in can persist a session based on a superseded credential.

This decision extends ADR-0005 across account administration and every authenticated capability. Eduardo Feliciano authorized the technical direction for specification and implementation. Formal PM and Tech Lead approval has not been recorded.

## Decision

- Acquire a PostgreSQL row lock on the target user before deriving and persisting an administrative update. An effective role, seller-code, or login-email change, a deactivation, or an accepted replacement password sets `revokedAt` on all of that user's unrevoked sessions in the same transaction. A revocation failure rolls back the account update.
- Preserve sessions for profile-only edits and identical role or seller-code assignments. Reject replacement with the current password and preserve the account and sessions in that case.
- Verify the password before acquiring the same user-row lock during sign-in. Under the lock, compare the current password hash to the verified snapshot and check that the account is still active before inserting the session, and use the current public user projection. A superseded hash returns the existing invalid-credentials response. A session issued before the administrative transaction commits is covered by its revocation.
- Keep the opaque Bearer token, idle timeout, logout, and authentication response shapes defined by ADR-0005. The guarantee applies to authentication checks after the administrative transaction commits.

## Consequences

### Positive

- Account data and the revocation of affected sessions commit together. Concurrent updates and sign-in use the latest account state under the same lock.
- Existing users, tokens, and session records can use the current database schema. Unrelated sessions and profile-only edits retain their existing behavior.

### Negative

- Sign-in and administrative writes for the same user can wait on that user's row lock. Requests authenticated before the commit may finish.
- Users with revoked sessions must sign in again. Deploy the updated sign-in and account write paths together across API instances. A rollback leaves already revoked sessions revoked.

## Alternatives considered

### Revoke sessions after updating the account

A separate revocation write creates a window between the two operations and leaves account data changed if revocation fails.

### Revoke sessions in the update transaction without coordinating sign-in

This handles rollback but still allows a concurrent sign-in to insert a session after revocation using a password hash it verified earlier.

## References

- [ADR-0005 — Session authentication](0005-session-authentication.md)
- [F01 OpenSpec design](../../openspec/changes/admin-users-and-sync-history/design.md#d4-serialize-credential-changes-and-session-issuance-on-the-affected-user)
- [F01 authentication requirements](../../openspec/changes/admin-users-and-sync-history/specs/user-authentication/spec.md)
- [F01 change summary](../changes/admin-users-and-sync-history.md)
