## Why

DistriLux administrators need to provision and maintain portal access and inspect recent ERP synchronization runs from the administrative portal. Sprint 3 task #28 extends F01 (US-001, PRD §4.2) while preserving seller portfolio isolation (RN-08) and the existing ERP freshness contract (F02, US-002, RN-15).

## What Changes

- Add administrator-only user listing, creation, and partial update via `GET /users`, `POST /users`, and `PATCH /users/:id`. Validate seller portfolios against stored ERP customer data and prevent administrators from removing their own `ADMIN` role.
- **BREAKING (session continuity):** An effective administrative change to a user's role or seller code, or a successful password replacement, ends that user's existing sessions. The user signs in again through the existing endpoint. Token format and login response shape stay compatible.
- Add administrator-only `GET /sync/runs` with fixed 50-record pages, deterministic ordering, ERP-only results, and safe error summaries. Preserve `GET /sync/status` and historical load behavior.
- Scope excludes self-registration, password recovery, email updates, user deletion, synchronization or load triggers, authentication redesign, and portal or mobile UI work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `user-accounts` — administrator listing, provisioning, partial updates, and seller portfolio invariants.
- `user-authentication` — invalidate affected sessions after security-sensitive account updates and reject session issuance based on superseded credentials.
- `erp-data-synchronization` — read paginated ERP run history while preserving the existing status contract.

These capabilities are currently defined in the active `base-data-model`, `f01-auth-api`, `erp-sync-persist`, and `erp-sync-schedule` changes.

## Impact

- API: four routes and their generated OpenAPI contracts, with existing Problem Details and Bearer authentication. No response contract changes to existing routes.
- Security: existing password hashing and token revocation, administrator-only actions, RN-08 portfolio enforcement, and RN-14 credential protection.
- Data: reuse `User`, `Customer`, `Session`, and `SyncRun`. No Prisma schema change, migration, or new dependency planned.
- Observability: retain request correlation and status while excluding credential and personal data, unsafe run error text, and internal diagnostics.
- Documentation: add executable requirements and a Consolidation change summary. The shared session revocation policy warrants an ADR during Consolidation.
- Decision status: Eduardo Feliciano authorized the initial technical direction for SDD. Formal PM and Tech Lead approval has not been recorded. The ERP-only interpretation is subject to PM alignment.
