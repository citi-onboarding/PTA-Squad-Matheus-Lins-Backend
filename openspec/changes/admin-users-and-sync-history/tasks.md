## 1. SDD

- [x] 1.1 Consolidate the official task template for F01 / US-001 and Sprint 3 task #28 using Eduardo Feliciano's initial technical direction, and record the approval status and ERP-only interpretation.
- [x] 1.2 Add the proposal, design, and deltas for user accounts, authentication, and ERP data synchronization. Record database and contract compatibility and the Consolidation ADR decision.
- [x] 1.3 Run strict OpenSpec validation for this change and the full repository.

## 2. Red

- [ ] 2.1 Explain the intended test changes in Brazilian Portuguese, then obtain explicit confirmation to start Red per `AGENTS.md`.
- [x] 2.2 Developer writes HTTP tests at the `createApp` boundary for all four admin routes. Cover accepted ADMIN sessions, 401 without a valid session, and 403 for SELLER, MANAGER, and FINANCE. For user endpoints, cover safe response fields and logs, listing order and emptiness, valid provisioning and normalization, duplicate emails, invalid fields and passwords, seller-code validation, unknown IDs, strict partial updates, role transitions, and self-demotion with no partial effects.
- [x] 2.3 Developer writes PostgreSQL integration tests for canonical and mixed-case email collisions, concurrent equivalent email creates, scrypt-only storage, seller login and portfolio isolation, persisted changes and omissions, and concurrent account updates that preserve account invariants.
- [x] 2.4 Developer writes PostgreSQL integration tests for role and portfolio changes revoking every target session, unrelated sessions remaining valid, profile-only and no-op assignments retaining sessions, explicit password replacement including self-edit, rejection of reusing the current password, old and new login behavior, and rollback of account changes if revocation fails. Cover both write orderings of overlapping login and password replacement with controlled synchronization.
- [x] 2.5 Developer writes history HTTP tests for the response schema, query bounds and defaults, empty pages, running and completed outcomes, safe known and unknown errors, absence of ERP calls or mutation, and the existing `GET /sync/status` behavior for each signed-in role and unauthenticated callers.
- [x] 2.6 Developer writes PostgreSQL integration tests for the 50-record boundary, stable ties in `startedAt`, exclusion of `HISTORY_LOAD` from records and totals, and the consistent run counts and timestamps in the paginated response.
- [ ] 2.7 Run the narrowest test or filtered integration file first, then the related new cases. Record commands and expected behavioral failures separately from passing compatibility cases.
- [x] 2.8 After confirmation, add PostgreSQL integration regressions for literal email identity, legacy mixed-case login and collisions, concurrent equivalent creates, JSON parsing after authorization, safe rejected writes, and name validation for U+0000 and accented names. Run the targeted regressions and record the observed failures before changing production code.
- [x] 2.9 After confirmation, add and run PostgreSQL regressions for legacy and ambiguous seed identities, seed idempotency, and HTTP 422 with no portfolio lookup or mutation for a seller code containing U+0000 on both account write routes. The targeted Red run failed all four tests as expected. The seed returned eight accounts instead of six, accepted the ambiguous identity and grew three accounts to seven. POST and PATCH each returned HTTP 500 instead of 422 and issued one portfolio query instead of zero.

## 3. Green

- [ ] 3.1 Explain the minimal planned implementation in Brazilian Portuguese, then obtain explicit confirmation to start Green.
- [x] 3.2 Implement the administrative account contracts and existing auth integration, including canonical email writes and conflict translation, portfolio validation, protected logs and responses, and Prisma transactions coordinating account updates and session issuance.
- [x] 3.3 Implement the ERP history read projection, authorization, pagination, and error mapping alongside the existing status route. Register the schemas and regenerate `openapi.json` with `pnpm openapi:generate`.
- [ ] 3.4 Run the same targeted commands used in Red and record the actual passing output.
- [x] 3.5 After confirmation, fix literal email comparisons, scope administrative JSON parsing and safe error handling, and reject U+0000 in the shared editable name validation. Rerun the review regressions and compare the generated OpenAPI contract with the original.
- [x] 3.6 After confirmation, reuse literal identity comparison in the official seed and reject U+0000 in effective seller codes before the portfolio lookup. The targeted PostgreSQL run passed all four regressions.

## 4. Refactor

- [ ] 4.1 Explain the intended behavior-preserving improvements in Brazilian Portuguese, then obtain explicit confirmation to start Refactor.
- [x] 4.2 Refine code and tests where the exercised scenarios expose duplication or unclear boundaries. Rerun the related tests and record their actual output.
- [x] 4.3 After confirmation, review the correction for unnecessary changes, rerun the regressions and applicable gates, and perform a new independent review of the three findings.
- [x] 4.4 After confirmation, review the two remaining corrections and their security and integration regressions. The focused runs passed 4 new regressions and 34 selected review and seed tests. Before merging main, format, verify, build, coverage, and integration passed. Verify reported 711 tests, 3 architecture tests, and 16 valid OpenSpec items. PostgreSQL integration reported 260 passes with 11 live ERP tests skipped.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` (including typecheck, lint, tests, architecture, strict OpenSpec validation, OpenAPI and skills checks), `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`. The merged main introduced migrations, so also run the container smoke test. See the change summary for observed output.
- [x] 5.2 Prepare the templated change summary and the ADR for security-sensitive session revocation using the real implementation and verification evidence. Record the actual approval status and update both indexes.
- [x] 5.3 Review and prepare the pull request evidence. Keep the change active for PR review. Archiving after merge requires its own explicit confirmation.

## 6. PM additions of 2026-12-08 (implemented in the PM review)

- [x] 6.1 Merge `origin/main`: mount `/history-load` on the shared `routes` router and renumber this change's ADR from 0015 to 0017.
- [x] 6.2 Spec: editable email in `PATCH /users/:id` (normalized, HTTP 409 when used by another account, sessions revoked), `User.active` with deactivation and reactivation, sign-in and sessions refused for a deactivated account, active accounts listed first with the `status` filter, and HTTP 422 for self-demotion and self-deactivation; design D7 and ADR 0017 updated.
- [x] 6.3 Red: PostgreSQL integration tests for the test-account email change, the duplicate email, deactivation, reactivation, the deactivated sign-in and session, self-deactivation, and the list order and filter; the existing projection and self-demotion assertions moved to the new contract. `Tests 16 failed | 54 passed (70)`.
- [x] 6.4 Green: migration `20261208120000_user_active`, the account schemas, service, repository, and routes, and `canSignIn` in the authentication module; unit tests for the deactivated sign-in and session. `Tests 70 passed (70)` (integration) and `Tests 72 passed (72)` (unit); the migration matches the schema (`prisma migrate diff` empty).
