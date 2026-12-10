## Why

Contracts only show their notice state when the manager opens the contract list
and filters it. Task #39 (F22, US-022, RN-11) gives her a queue of the notices
that are due or overdue, and a way to mark each one as handled with who handled
it and when. The web portal (paired change) turns that queue into a banner and
a notices page, and the manager app (#43) will read the same API.

## What Changes

- A new `ContractNoticeHandling` table in an additive migration: one row per
  contract and notice deadline, with the manager who handled it, the instant,
  and an optional note of at most 500 characters.
- `GET /contract-notices`:
  - lists the contracts in `NOTICE_DUE` or `NOTICE_OVERDUE` (the #21
    `contractStatus`) without a handling for their current notice deadline;
  - orders them by the closest notice deadline, then by number.
- `POST /contract-notices/:contractId/handled` with `{ note? }`:
  - records the handling and answers 201 `{ handledBy: { id, name }, handledAt }`;
  - answers 400 for a note over 500 characters, 404 for an unknown contract,
    and 409 when the notice is already handled or the contract is not in the
    queue.
- Both routes are for the manager only (403 for other roles).
- Not included:
  - the app (#43);
  - `EXPIRED` contracts in the queue;
  - e-mail or push;
  - a history of handled notices;
  - undoing a handling or editing a contract;
  - changes to the #21 states, window or deadline rule.

## Capabilities

### New Capabilities

- `contract-notices`: the queue of contract notices to send and the manager's
  record of each handled notice.

### Modified Capabilities

None. `supply-contracts` (#21, change `f21-contracts`) is reused without
changing its requirements.

## Impact

- **API:** two new routes in the `contracts` module, added to the OpenAPI
  contract. Existing routes are unchanged.
- **Database:** one new table with foreign keys to `Contract` and `User`
  (restrict on delete) and a unique key on (contract, notice deadline). The
  migration only adds.
- **Security:** manager only (RN-08); the note is plain text, validated and
  never logged.
- **Observability:** no new logs. Errors are RFC 9457 problems.
- **Documentation:** the change summary and this task's file. An ADR is
  evaluated at closing.
