---
change_id: f22-contract-notices
date: 2026-12-09
status: in-progress
owners: [thiagoac07]
tags: [F22, US-022, RN-08, RN-11, contracts, sprint-3]
related_adrs: []
openspec_change: openspec/changes/f22-contract-notices/
---

# Contract notices API and handling

## Objective

Give the manager the queue of supply contracts whose renewal notice is due or
overdue, and let her record who handled each notice and when (task #39, F22,
US-022, RN-11). The web portal and the manager app (#43) read the same API.

## Change made

- **New table:** `ContractNoticeHandling` (`contractId`, `noticeDeadline`,
  `handledByUserId`, `handledAt`, `note`), created by the additive migration
  `20261209120000_contract_notice_handling`. It has a unique key on
  (`contractId`, `noticeDeadline`) and foreign keys to `Contract` and `User`
  that restrict delete.
- **New routes in the `contracts` module, for the manager only:**
  - `GET /contract-notices`;
  - `POST /contract-notices/:contractId/handled`.

  Their Zod schemas are registered in the OpenAPI document.

- **The queue reuses the #21 rule.** `noticeDeadline`, `contractStatus` and
  `recifeToday` from `contract-notice.ts` decide the state; there is no copy of
  the rule.
- **Shared helpers.** `contracts.repository.ts` exports `toDateColumn`,
  `fromDateColumn` and `prismaErrorCode`, and `contracts.service.ts` exports
  `compare`, for reuse.
- **Implementation detail:** the handling is keyed by the deadline it covered.
  A changed deadline therefore brings the notice back with no extra state, and
  two racing handlings end in one row and a 409 through the unique key.

## Resulting behavior

- `GET /contract-notices` lists the contracts in `NOTICE_DUE` (30 to 0 days
  before the notice deadline) or `NOTICE_OVERDUE` (deadline passed, term not
  ended) without a handling for their current deadline:
  - order: closest deadline first, then by number;
  - fields: `contractId`, `number`, `customerCode`, `customerName`, `endDate`,
    `noticeDeadline` and `status`.
- `ON_TIME` and `EXPIRED` contracts never appear. At 31 days a contract is
  absent; at 30 and 0 days it is listed.
- `POST /contract-notices/:contractId/handled` with `{ note? }` records the
  handling and answers 201 `{ handledBy: { id, name }, handledAt }`. The note
  is trimmed, and a blank note is stored as null. The contract leaves the
  queue.
- **Refused handlings:**
  - a second handling of the same deadline: 409;
  - an `ON_TIME` or `EXPIRED` contract: 409;
  - an unknown contract: 404;
  - an invalid id or a note over 500 characters: 400.

  None of them stores anything.

- **Changed deadline:** when a contract's notice deadline changes, its notice
  returns to the queue. A handled notice that becomes overdue on the same
  deadline stays handled.
- **Access:** without a session the routes answer 401; for sellers, finance and
  administrators they answer 403 "Você não tem acesso a esta página".

## Impact

- **API:** two new routes; existing routes are unchanged (`openapi.json` only
  gains lines).
- **Database:** one additive migration; no existing table changes.
  Rollback: drop the table.
- **Clients:** the web portal (paired change `f22-contract-notices`) and,
  later, the manager app (#43).
- **Security:** manager only (RN-08). The note is validated and never logged.
- **Risk:** the queue is computed on each read over every contract (tens of
  rows), like `GET /contracts`.

## Validations executed

Run on 2026-12-09 (Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`, Docker 29.9.2).

| Command                                                                               | Result                                                                                                                                  |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                   | `All matched files use Prettier code style!`                                                                                            |
| `pnpm verify`                                                                         | exit 0; `Tests 1190 passed (1190)`; architecture `3 passed`; `Totals: 27 passed, 0 failed (27 items)`; OpenAPI and skills checks passed |
| `pnpm exec vitest run --coverage --exclude '**/*.integration.test.ts' --maxWorkers=2` | exit 0; `Tests 1190 passed`; all files 96.85% lines                                                                                     |
| `pnpm test:integration`                                                               | exit 0; `Test Files 24 passed \| 1 skipped (25)`, `Tests 377 passed \| 11 skipped (388)`                                                |
| `pnpm build`                                                                          | exit 0                                                                                                                                  |
| `openspec validate f22-contract-notices --strict`                                     | `Change 'f22-contract-notices' is valid`                                                                                                |

**Browser check against the local API** (disposable database
`f22_notices_check`, fictional data, with the paired web change):

- **Queue:** `GET /contract-notices` listed the overdue contract, then the two
  due contracts; the on-time and expired contracts were absent.
- **Handling:** marking a notice answered 201, and the queue lost it. Marking
  it again answered 409 "This notice deadline was already handled." Marking an
  on-time contract answered 409.
- **Seller:** the seller got 403.

The Red, Green and Refactor evidence is in the change folder.

## Related artifacts

- Task: [docs/tasks/contract-notices.md](../tasks/contract-notices.md)
- Proposal: [proposal.md](../../openspec/changes/f22-contract-notices/proposal.md)
- Specification:
  [specs/contract-notices/spec.md](../../openspec/changes/f22-contract-notices/specs/contract-notices/spec.md)
- Design: [design.md](../../openspec/changes/f22-contract-notices/design.md)
- Tasks: [tasks.md](../../openspec/changes/f22-contract-notices/tasks.md)
- Related change: `f21-contracts` (contract states and deadline).
- ADR: Not applicable.
  - **What changed:** one additive table and two routes inside the `contracts`
    module. They follow the existing patterns: a manager-only router, Zod and
    OpenAPI, the Prisma repository, and a unique key for concurrency.
  - **Why no trigger fires:** no new dependency or provider, no change to a
    shared boundary, and no new security invariant beyond RN-08, which already
    applies. The keying by deadline is recorded in the spec and the design, and
    the table can be dropped without touching other data.

## Usage

- `GET /contract-notices` with the manager's bearer session.
- `POST /contract-notices/{contractId}/handled` with an optional
  `{ "note": "…" }` of up to 500 characters.

## Implementation notes

- No route edits a contract or its deadline today. The changed-deadline rule
  is tested by changing the stored dates directly.
- Handled notices have no history route. The rows stay in the database for a
  later need.
