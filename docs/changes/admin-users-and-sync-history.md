---
change_id: admin-users-and-sync-history
date: 2026-12-06
status: in-progress
owners: [Eduardo Feliciano Santos Rocha]
tags: [f01, us-001, rn-08, rn-14, rn-15, auth, erp-sync]
related_adrs: [ADR-0017]
openspec_change: openspec/changes/admin-users-and-sync-history/
---

# Administer portal accounts and read ERP synchronization history

## Objective

Give DistriLux administrators the backend operations required by Sprint 3 task #28 to provision and maintain portal access and inspect ERP synchronization runs. F01 covers US-001, RN-08 and RN-14 and preserves the F02 freshness contract from US-002 and RN-15.

## Change made

- Added administrator-only `GET /users`, `POST /users`, `PATCH /users/:id`, and `GET /sync/runs`. HTTP validation and the generated OpenAPI use the same Zod schemas.
- Coordinated account updates and session issuance through a lock on the affected user. The security invariant spans administrative writes and authentication and warrants [ADR-0017](../adr/0017-atomic-session-revocation.md).
- Added on 2026-12-08 at the PM's request: the login email is editable through `PATCH /users/:id`, and the additive migration `20261208120000_user_active` adds `User.active` (default true) to deactivate and reactivate accounts. `canSignIn` in the authentication module is the single rule checked at sign-in, at session issuance under the user lock, and on every authenticated request.
- Merged `origin/main` at `ae3ae2d`, and again at `c4e337c` on 2026-12-08. The app composition retains the customer refresh, churn-risk, contracts, dashboard, and document triage routes and preserves dashboard query redaction and F01 route privacy.

## Resulting behavior

- Administrators can list accounts with active accounts first, then by name and ID, filtered by `status=active|inactive|all`, create accounts with normalized email and a securely hashed password, and update the supported account fields individually. Seller access is constrained to the stored ERP portfolio. Invalid input, duplicate email, unknown users, missing portfolios, self-demotion, and self-deactivation receive safe Problem Details.
- A test account becomes the real person's account by changing its email and setting a new password: the old email stops signing in and the seller code and portfolio stay the same. An email used by another account answers HTTP 409 and changes nothing. A deactivated account stays listed, its sessions end, and its sign-in answers exactly like wrong credentials; reactivation restores sign-in with the same password and portfolio.
- Changes to role, portfolio, or email, deactivations, and accepted password replacements revoke the affected user's sessions atomically. Profile-only edits, unchanged assignments, and rejected updates preserve sessions. Sign-in with a superseded password fails even if verification started before the update.
- Literal case-insensitive email lookup handles legacy casing and special characters in login and account creation. The seed preserves matching legacy accounts and stops before writing when a planned identity is ambiguous. Administrative writes authorize before parsing JSON, reject U+0000 in names, and return HTTP 422 before querying a seller code containing U+0000.
- ERP history returns 50 records per page with descending start time and ID, stable page metadata for a fixed dataset, and sanitized errors. It reads stored ERP attempts and excludes historical load records. Existing signed-in roles keep access to `GET /sync/status`.

## Impact

- **API and privacy** — Existing login, profile, logout and sync status contracts are retained. Affected users sign in again after a security-sensitive edit. Public account responses and logs exclude credentials and internal diagnostics.
- **Database and deployment** — F01 adds one additive migration, `20261208120000_user_active`; existing accounts stay active. Deploy it before the 2026-12-10 homologation so the test accounts can be handed over. The merged main brought three additive migrations for churn risk, contracts, and document triage. Roll out the F01 write and sign-in paths together. Reverting F01 removes its four endpoints and new revocation behavior. Previously revoked sessions stay revoked.
- **Rollout scope** — The backend change is ready for PR review. The OpenSpec change remains active, and the ERP-only history interpretation remains subject to formal PM alignment. Formal PM and Tech Lead approval has not been recorded.

## Validations executed

Validation used Node.js 22.23.1, pnpm 12.5.1, and disposable `postgres:17-alpine` databases. The comparison base was `origin/main` at `ae3ae2d`.

| Command                                                                                               | Observed result                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` and `pnpm db:generate`                                               | Lockfile passed supply-chain checks for 879 entries. Prisma Client 7.10.1 was generated.                                                                   |
| `pnpm exec vitest run src/app/admin-users.test.ts src/app/sync-runs.test.ts`                          | `Test Files 2 passed (2)`, `Tests 77 passed (77)`.                                                                                                         |
| `pnpm openapi:generate`                                                                               | Exit 0. Compared all 22 paths and component definitions from main, plus F01's administrative and existing auth/status contracts.                           |
| `pnpm format:check`                                                                                   | `All matched files use Prettier code style!`                                                                                                               |
| `pnpm verify`                                                                                         | Typecheck, lint, OpenAPI and skills checks exited 0. Vitest reported 1,002 tests and 3 architecture tests. Strict OpenSpec reported `22 passed, 0 failed`. |
| `pnpm build`                                                                                          | `pnpm typecheck && tsc -p tsconfig.build.json` exited 0.                                                                                                   |
| `pnpm test:coverage`                                                                                  | 1,002 tests passed. Statements 96.76%, branches 93.10%, functions 97.67%, lines 96.82%.                                                                    |
| `pnpm test:integration`                                                                               | `Tests 312 passed \| 11 skipped (323)`. All 10 migrations applied to the disposable database fixtures.                                                     |
| `pnpm test:integration src/app/admin-users.integration.test.ts src/app/sync-runs.integration.test.ts` | `Test Files 2 passed (2)`, `Tests 66 passed (66)`. The dedicated F01 total was 143.                                                                        |
| `pnpm exec openspec validate admin-users-and-sync-history --strict --no-interactive`                  | `Change 'admin-users-and-sync-history' is valid`.                                                                                                          |
| `pnpm test:container`                                                                                 | `Production container smoke test passed.` All 10 migrations applied, and liveness, readiness, OpenAPI, and Swagger UI responded successfully.              |

After the 2026-12-08 additions and the merge of `origin/main` at `c4e337c`, the gates were run again:

| Command                 | Observed result                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`     | `All matched files use Prettier code style!`                                                                                                                              |
| `pnpm verify`           | Typecheck, lint, OpenAPI and skills checks exited 0. Vitest reported `Tests 1165 passed (1165)` and 3 architecture tests. Strict OpenSpec reported `26 passed, 0 failed`. |
| `pnpm test:coverage`    | 1,165 tests passed. Statements 96.85%, branches 93.33%, functions 97.72%, lines 96.92%.                                                                                   |
| `pnpm build`            | Exit 0.                                                                                                                                                                   |
| `pnpm test:integration` | `Test Files 23 passed \| 1 skipped (24)`, `Tests 371 passed \| 11 skipped (382)`. All 12 migrations applied, including `20261208120000_user_active`.                      |
| `pnpm test:container`   | `Production container smoke test passed.` All 12 migrations applied.                                                                                                      |

The 11 live ERP cases were skipped in `src/shared/erp/erp-client.integration.test.ts` with `ERP_API_KEY` unset. The targeted correction-phase results available from before the merge are recorded in [tasks.md](../../openspec/changes/admin-users-and-sync-history/tasks.md). Original baseline Red, Green, and Refactor command logs were unavailable during consolidation.

## Related artifacts

- [Proposal](../../openspec/changes/admin-users-and-sync-history/proposal.md)
- [Design](../../openspec/changes/admin-users-and-sync-history/design.md)
- [Tasks](../../openspec/changes/admin-users-and-sync-history/tasks.md)
- [User accounts specification](../../openspec/changes/admin-users-and-sync-history/specs/user-accounts/spec.md)
- [User authentication specification](../../openspec/changes/admin-users-and-sync-history/specs/user-authentication/spec.md)
- [ERP synchronization specification](../../openspec/changes/admin-users-and-sync-history/specs/erp-data-synchronization/spec.md)
- [ADR-0017 — Atomic session revocation](../adr/0017-atomic-session-revocation.md)

## Usage

Sign in through `POST /auth/login` with an administrator account and send its Bearer token to the user-management and ERP history endpoints. Use `GET /sync/runs?page=2` to request the second page. Use the existing sign-in flow again when a session is revoked.

## Implementation notes

- The lookup on `LOWER(email)` preserves legacy identities without a schema migration. The existing unique constraint serializes equivalent canonical writes through the supported account writers. Direct writers that bypass normalization are outside that guarantee.
- Authenticated requests already in flight may finish after revocation. Changes to the stored sync runs can shift records between separate page requests.
