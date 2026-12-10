## Context

- `contracts` (#21) stores contracts and derives `noticeDeadline` and the
  state at read time from `contract-notice.ts`, with today as the Recife
  calendar date.
- No column holds the state, so a notice can only be "handled" for a given
  deadline.
- The routes are manager-only through `requireRole("MANAGER")`, and rule
  errors map to problems in the router.

## Goals / Non-Goals

**Goals:**

- One source of the notice rule: the queue calls `noticeDeadline` and
  `contractStatus`.
- A handling that cannot be stored twice for the same deadline, even under two
  concurrent requests.

**Non-Goals:**

- Editing contracts. No route changes a deadline today; the "deadline changes"
  rule is enforced by keying the handling on the deadline, and is tested by
  changing the stored dates directly.

## Decisions

### D1. The handling is keyed by (contract, notice deadline)

- `ContractNoticeHandling` has:
  - `id`;
  - `contractId`, an FK to `Contract` that restricts delete;
  - `noticeDeadline` (`@db.Date`);
  - `handledByUserId`, an FK to `User` that restricts delete;
  - `handledAt`;
  - `note` (`VARCHAR(500)`, nullable);
  - `@@unique([contractId, noticeDeadline])`.
- The queue keeps a contract when no handling matches its current deadline. A
  changed deadline therefore brings it back with no extra state.
- The unique key turns a second handling, even a concurrent one, into a
  Prisma `P2002`, which the repository returns as "already handled", so the
  route answers 409.
- Rejected:
  - a `handledAt` column on `Contract`: it changes the #21 table and loses the
    link to the deadline;
  - deleting handlings when a deadline changes: there is no edit flow, and it
    would erase history.

### D2. Routes in the `contracts` module, mounted at `/contract-notices`

- `createContractNoticesRouter` sits next to `createContractsRouter` in the
  same module and is mounted in `createApp`. It has the same
  `requireAuth` + `requireRole("MANAGER")` and the same problem mapping.
- `ContractNoticeService` calls `noticeDeadline`, `contractStatus` and
  `recifeToday` from `contract-notice.ts`, the same functions behind
  `GET /contracts`, so the state and the deadline have one source. It also
  reuses `compare` from `contracts.service.ts` and the date and Prisma error
  helpers from `contracts.repository.ts` (Refactor).
- A new `ContractNoticeRepository` (`contract-notices.repository.ts`)
  provides `listCandidates()` and `findCandidate(id)`, each contract with the
  deadlines it was handled for, and `recordHandling(...)`.

  The list loads every contract. There are tens of contracts, so the filter
  stays in the service, like `GET /contracts`.

- Rejected: a separate module. Notices are contract rules, and modules may not
  import each other.

### D3. The handling decides its outcome in order

1. The contract does not exist → 404.
2. Its state today is neither `NOTICE_DUE` nor `NOTICE_OVERDUE` → 409 ("not
   in the notice queue").
3. Its current deadline is already handled → 409 ("already handled"). A race
   that reaches the insert becomes the same 409 through the unique key.
4. Otherwise the row is stored with the trimmed note (blank becomes null), and
   the route answers 201 with `{ handledBy: { id, name }, handledAt }`.

### D4. Validation

- The params schema accepts a positive integer `contractId`.
- The body schema is the object `{ note?: string }`: the note is trimmed, and
  over 500 characters it is refused with 400 through the existing Zod error
  handler. The route reads an absent body as `{}`, so the published contract
  describes an object, never null (citi-review-change finding, 2026-12-09).
  A malformed or `null` JSON body is refused by `express.json` before the
  route, but the shared problem handler answers it with 500 for every route:
  a pre-existing issue outside this change, reported to the team.
- Responses are validated before sending, as in #21.

## Risks / Trade-offs

- [The queue is computed on each read] → Tens of contracts; the same approach
  as `GET /contracts`.
- [A handled `NOTICE_DUE` notice that becomes `NOTICE_OVERDUE` stays handled]
  → Intended: the deadline did not change, so the manager already decided.
  Recorded in the spec ("only the deadline it was recorded for").

## Migration Plan

Additive migration `contract_notice_handling`. Rollback: the table can be
dropped; no other table depends on it.
