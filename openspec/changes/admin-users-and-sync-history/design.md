## Context

See [proposal.md](proposal.md) for the Sprint 3 scope. ADR-0005 uses opaque Bearer tokens, hashed token storage, an eight-hour idle timeout, and `Session.revokedAt`. The current authentication repository joins the session to its user, so a request uses the current role and seller code. Current sign-in verifies the password before creating a session in a separate write. That gap matters when administrative updates start revoking sessions.

`User.email` has a regular PostgreSQL unique index. Authentication normalizes email input and looks up existing accounts case-insensitively. The seed is the existing account writer and creates lowercase emails. `Customer.sellerCode` is indexed and identifies the stored ERP portfolio. `SyncRun` contains rows for ERP synchronization and the separate historical load.

## Goals / Non-Goals

**Goals:** Preserve the app composition and module boundaries, enforce account invariants and transactionality, and give the admin a validated read model for sync operations.

**Non-Goals:** A replacement session mechanism, changes to the ERP scheduling or history-load paths, new persistence infrastructure, and changes to existing read contracts.

## Decisions

### D1. Reuse existing authentication and authorize each administrative route

Mount the account routes through `createApp`, using injected data access and the existing `requireAuth` and `requireRole("ADMIN")`. Keep account administration within the authentication/account boundary so it can reuse the same password primitive and coordinate session persistence without module-to-module imports. Keep ERP history in the existing ERP sync boundary, with read-only dependencies separate from dispatch and scheduling. Apply the admin guard to `/runs` only in that router. A router-wide admin guard there would break the existing status route.

Use the current role in the authenticated principal. Preserve `customerPortfolio` and exact matching with `Customer.sellerCode` for seller access. For new scope, reject mismatched roles and codes at the administrative boundary without widening existing authorization or changing how customer routes interpret their principals.

### D2. Validate public account operations at the HTTP boundary

Use Zod params, body, query, and response schemas and register the same schemas for OpenAPI. Follow the existing positive integer ID and JSON response pattern for PATCH. Project explicit public fields at persistence and serialization boundaries. Retain validated Problem Details and correlated request logging with safe route templates and generic internal errors. Use the existing privacy handling for request paths and unhandled errors as a precedent. Raw database errors can carry account values, so they must stay out of logs and responses for these routes.

Run the session and administrator guards before JSON parsing for account writes. Let the account router select its write middleware using its route definitions and share the app's JSON parser and request limit. Map recognized malformed JSON errors to safe HTTP 400 Problem Details without logging the parser error or the request body. Keep the existing internal error policy and the parsing order of other routes. Use the same input name validation for creation and update to reject U+0000 and preserve valid Unicode names as supplied.

| Route                   | Successful response                                                   | Route-specific errors                                                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /users`            | `200 { items: PublicAdminUser[] }`, ordered by name then ID ascending | —                                                                                                                                                                                               |
| `POST /users`           | `201 PublicAdminUser`                                                 | `400` malformed JSON, invalid fields, or incompatible role/code, `409` duplicate email, `422` nonexistent portfolio code                                                                        |
| `PATCH /users/:id`      | `200 PublicAdminUser`                                                 | `400` malformed JSON, invalid ID or fields, empty patch, incompatible role/code, or unchanged replacement credential, `403` self-demotion, `404` missing user, `422` nonexistent portfolio code |
| `GET /sync/runs?page=1` | `200 { items: SyncRunHistoryItem[], page, pageSize: 50, totalItems }` | `400` invalid pagination query                                                                                                                                                                  |

All four routes use `401` for invalid sessions and `403` for authenticated non-admins. `PublicAdminUser` is `{ id, name, email, role, sellerCode }` with nullable `sellerCode`. The history item fields are defined in the [ERP delta](specs/erp-data-synchronization/spec.md).

The update derives the effective role and code before it writes. A non-null code explicitly supplied for a non-seller produces `400`. Leaving `SELLER` clears any prior association. A resulting seller requires a nonblank exact match in stored customer data. This is a point-in-time check against ERP-backed data. A foreign key is unsuitable because multiple customers can share a seller code and subsequent ERP changes may remove the last customer in a portfolio. The existing portfolio policy still scopes that user by exact code. Reject self-demotion before persisting any fields or revoking sessions.

For a resulting seller, treat a nonblank code containing U+0000 as a missing portfolio. PostgreSQL cannot store that character in a text value. Return the existing `422` Problem Details before the portfolio lookup on both write paths.

### D3. Enforce email uniqueness using the canonical write value and the existing index

Reuse the login normalization of trimming and lowercasing. Use a case-insensitive collision check for previously stored mixed-case emails, then persist the canonical value. Translate a unique violation on the email constraint to the same `409`. The precheck cannot prevent a race by itself, while two concurrent creates through the supported writers both attempt the same canonical value and the unique index guarantees one committed account. The seed already writes canonical emails and PATCH does not edit email.

Use literal database equality for the case-folded email lookup in both sign-in and the administrative collision check. Pattern comparisons can treat valid address characters as wildcards. Share the SQL predicate with a bound email parameter. Use `EXISTS` for the administrative check so it returns a boolean without selecting account fields or password hashes. Sign-in selects the fields it needs to verify the credential and issue the session. Keep the existing email validator.

The official seed uses the same literal predicate to check each planned identity before writing. Zero matches allow the existing canonical upsert. One match preserves the entire account, including its stored email spelling. Multiple matches stop the seed with a generic conflict message that omits account data.

A database-wide case-insensitive constraint would also govern arbitrary SQL or future noncanonical writers. That would require explicit cleanup rules for existing collisions and a migration. It is unnecessary for the supported writers. Direct writes outside the application and seed are outside the guarantee. No existing emails need to be rewritten for this change.

### D4. Serialize credential changes and session issuance on the affected user

Use the existing seed's `hashPassword` function and verification semantics. Apply the eight-character minimum only to administrative create and password update input. Preserve the login validator so previously valid credentials can still authenticate.

Complementary decision: return HTTP 400 Problem Details when a proposed replacement matches the current password. Keeping the same secret would leave the previous credential usable even if every session were revoked. The rejected request preserves the account and its sessions. Eduardo Feliciano accepted this decision as part of the initial technical direction.

Use a Prisma interactive transaction for PATCH. Acquire a PostgreSQL row lock on the affected `User` before deriving the update from its current state, and set `revokedAt` on its unrevoked sessions in the same transaction when role or seller code effectively changes or a replacement password is accepted. The database already supports this through the user key and the index on `Session.userId`. Reuse the existing parameterized row-locking precedent in the orders repository. A failed revocation rolls back the account mutation. Concurrent patches serialize so the effective-role, previous-password, and revocation decisions use the current committed state. Leave name-only changes and identical role or code assignments alone.

Use the same user-row lock in the login session-persistence operation. Verify the password against the snapshot outside the lock, then recheck under the lock that the user's hash still matches the verified snapshot before inserting a session. Use the current user projection for the login response. If the hash changed, fail the stale attempt through the existing invalid-credentials response. Both paths acquire the user lock before writing sessions. A login that inserts first is covered by the later revocation. A login that inserts after PATCH must pass the current credential check and uses the current authorization state. This avoids the gap left by revoking sessions after a standalone account write or relying on a bulk revocation without coordinating session issuance.

Tokens, idle timeout, logout, and auth response shapes retain the ADR-0005 contract. Any request authenticated before the administrative commit can finish. The guarantee starts with subsequent authentication checks, including checks of tokens returned by an overlapping sign-in.

### D5. Read a bounded ERP-only history with safe error summaries

Filter both count and rows by `type = ERP_SYNC` and select just the history projection and fields needed for sorting. Include all ERP sync entities and results. Use a consistent count/page snapshot with Prisma `RepeatableRead`, following the customer repository precedent. Compare the requested page to the number of pages before calculating an offset for an out-of-range page. Numeric pagination fits an administrative table with direct page navigation and an eligible total. Cursor pagination avoids many offset costs but would change those interactions.

Use a strict single `page` query with default 1 and validate it as a positive safe integer in decimal form. Clients cannot set a page size. Sort by `startedAt DESC, id DESC` for a stable dataset. The ERP-only interpretation excludes `HISTORY_LOAD` from the count and rows and leaves the load process and its data intact. Eduardo authorized this scope as the initial interpretation for SDD. PM alignment can revise it through an OpenSpec update.

At the response boundary, use an allowlist of known ERP failure reasons and validated summaries derived from safe fields. Examples include rate limiting, stale runs, dependency skips, and aggregate rejection counts. Use a fixed generic error for unrecognized non-null stored text, and null when no error was stored. Passing arbitrary stored strings through would create a disclosure path for legacy or future failure messages. The read path has no dependency on ERP credentials or the ERP client.

### D6. Record the authentication policy in an ADR

Revocation changes a security invariant relied on by all authenticated capabilities, warrants an ADR, and extends ADR-0005. During Consolidation, record the policy, transaction and session issuance coordination, compatibility effects, and approval status in a new ADR. Keep the accepted ADR-0005 intact. Eduardo Feliciano authorized the technical direction for SDD. No formal PM or Tech Lead approval has been recorded.

### D7. Editable login email and deactivation (PM, 2026-12-08)

The published test accounts (`@distrilux.test`) must become the real people's accounts before the 2026-12-10 homologation, keeping their seller code and history. `PATCH /users/:id` therefore also accepts `email`, normalized as at sign-in and checked under the user lock against every other account (`LOWER(email)`), with the unique index as the last guard (HTTP 409 either way). A new `User.active` column (default true, one additive migration) deactivates an account instead of deleting it, so orders, contacts, and documents stay linked. A changed email or a deactivation revokes the sessions in the same transaction as D4. `canSignIn` in the authentication module is the one rule for a usable account: sign-in answers a deactivated account exactly like an unknown one, session issuance re-checks it under the lock, and every authenticated request rejects it. Self-demotion and self-deactivation answer HTTP 422, as the task's error table requires. `GET /users` lists active accounts first and accepts `status=active|inactive|all`.

## Risks / Trade-offs

- Concurrent login and PATCH can contend on one user row. Keep the transaction short and keep initial login password verification outside the critical section.
- The unique index on `User.email` describes the stored value and cannot directly service a lookup on `LOWER(email)`. A PostgreSQL 17.12 `EXPLAIN ANALYZE` with about 10,000 synthetic accounts showed an index scan for exact `email` equality and a sequential scan for a missing `LOWER(email)` match. The `EXISTS` check stops at the first matching account. Keep the current index for concurrent writes and measure lookup latency on representative data before considering a separate expression index.
- A mixed application rollout could expose older sign-in instances that bypass the issuance lock. Coordinate rollout so administrative security-sensitive writes are enabled only when all handling instances use the new credential check.
- New or changing runs can move records between independent page requests. Ordering is deterministic for a stable dataset and each response uses a consistent snapshot.
- A large ERP run history may increase offset and count cost. Start with the existing model and measure before adding an index or changing storage.
- A credential update can force an administrator's active session to sign in again. The successful PATCH response completes normally and subsequent requests use the existing HTTP 401 contract.

## Migration Plan

Use the existing `User`, `Session`, `Customer`, and `SyncRun` structures. Ship the coordinated login and administrative update paths together. No schema migration, backfill, or new dependency is required. Reverting the release removes the new endpoints and new revocation behavior. Sessions already revoked remain revoked and users can sign in again.
