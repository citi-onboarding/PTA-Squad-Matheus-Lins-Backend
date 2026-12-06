---
change_id: f21-contracts
date: 2026-12-04
status: in-progress
owners: [thiagoac07]
tags: [F21, US-021, EP-09, RN-08, RN-11, contracts]
related_adrs: []
openspec_change: openspec/changes/f21-contracts/
---

# Supply contracts API: store, list, and read with the notice state

## Objective

Supply contracts arrived as PDFs in a folder, and 2 of the 6 current contracts
passed their notice deadline unnoticed (PRD 4.1). The manager needs every
contract with the state of its notice period to decide in time whether to renew
(F21, US-021, EP-09).

## Change made

- New `Contract` table (migration `20261205001417_contracts`) with a unique
  `number`, foreign keys to `Customer(code)` and `User(id)` with `RESTRICT`, an
  index on `customerCode`, `DATE` columns for `startDate` and `endDate`, an
  integer array for `paymentTermDays`, and a nullable `documentId` without a
  foreign key until the `Document` table exists (card #16).
- New module `src/modules/contracts/`, registered in `createApp` behind
  `requireAuth` and `requireRole("MANAGER")`:
  - `contract-notice.ts`: pure functions for the notice deadline (RN-11), the
    notice state, today in America/Recife, and calendar-date validation.
    Arithmetic uses day numbers of `YYYY-MM-DD` strings, never local time.
  - `contracts.schemas.ts`: Zod schemas for the body, query, id, and responses;
    the same schemas register the three paths in `openapi.json`.
  - `contracts.repository.ts`: Prisma persistence. A unique violation (`P2002`)
    becomes a duplicate number and a foreign-key violation (`P2003`) an unknown
    customer, so concurrent posts of one number store a single row.
  - `contracts.service.ts`: adds the deadline and state on every read, filters by
    state, and sorts by deadline then number.
  - `contracts.routes.ts`: `POST /contracts`, `GET /contracts`,
    `GET /contracts/:id`; one error middleware maps rule errors to 404 and 409
    Problem Details.
- `openapi.json` regenerated.

## Resulting behavior

- Without a session, every contract route answers 401; SELLER, FINANCE, and
  ADMIN get 403 "Você não tem acesso a esta página" and nothing is stored.
- `POST /contracts` stores a confirmed contract and answers 201 with
  `customerName`, `noticeDeadline`, `status`, `createdBy`, and `createdAt`;
  a contract ending 2027-03-31 with 60 days of notice has the deadline
  2027-01-30.
- An omitted `documentId` is stored as null; a contract may start and end on the
  same day.
- An invalid field, an impossible date, payment terms not strictly ascending, or
  an end date before the start date answers 400; an unknown customer 404; a
  number already stored (after trimming) 409. None of them stores anything.
- The state uses today in America/Recife: `EXPIRED` after the end date,
  `NOTICE_OVERDUE` after the deadline, `NOTICE_DUE` from 0 to 30 days before it,
  `ON_TIME` otherwise. A deadline of today is `NOTICE_DUE`; an end date of today
  is not `EXPIRED`.
- `GET /contracts` lists by the closest deadline, then number, with optional
  `status` and `customerCode` filters; an unknown state answers 400 and no match
  answers 200 with `items: []`.
- With today 2026-12-03 the 6 sample contracts list as the answer key:
  CF-2025-011 `EXPIRED`, CF-2025-014 `EXPIRED`, CF-2025-019 `NOTICE_OVERDUE`,
  CF-2026-002 `NOTICE_DUE`, CF-2026-005 `NOTICE_DUE`, CF-2025-016 `ON_TIME`.
- `GET /contracts/:id` answers 200, 404 for an unknown id, and 400 for an id
  that is not a positive integer.

## Impact

- API: three new routes under `/contracts`; no existing route or response
  changes.
- Database: one additive migration creating `Contract`; no existing table or
  column changes. The back-relations on `Customer` and `User` create no column.
  A customer or user referenced by a contract can no longer be deleted
  (`RESTRICT`); the ERP sync does not delete customers.
- Consumers: the web `/contratos` screen (web change `f21-contracts`), the
  triage review that will save contracts (card #20), the contract proposal
  (card #19), and contract notices (F22) build on this contract. Card #19 must
  propose `paymentTermDays` as an integer array.
- No new dependency or environment variable.

## Validations executed

- Red: `pnpm exec vitest run src/modules/contracts/contract-notice.test.ts`:
  `Tests 23 failed (23)` on "Not implemented";
  `pnpm exec vitest run src/app/contracts.test.ts`: `Tests 57 failed (57)`, each
  expecting 201, 200, 400, 401, 403, 404, or 409 and getting 500 from the stubs;
  `pnpm exec vitest run --config vitest.integration.config.ts src/app/contracts.integration.test.ts`:
  `Tests 7 failed (7)`.
- Green and Refactor: `contract-notice.test.ts` `Tests 23 passed (23)`,
  `contracts.test.ts` `Tests 57 passed (57)`, `contracts.integration.test.ts`
  `Tests 7 passed (7)`.
- `prettier --check --ignore-unknown` on the changed files: `All matched files
use Prettier code style!`
- `pnpm verify`: `Test Files 37 passed (37)`, `Tests 714 passed (714)`;
  architecture `Tests 3 passed (3)`; `openspec validate --all --strict`
  `Totals: 16 passed, 0 failed (16 items)`; `openapi:check` and `skills:check`
  clean.
- `pnpm exec openspec validate f21-contracts --strict`: `Change 'f21-contracts'
is valid`.
- `pnpm test:coverage`: `Tests 714 passed (714)`, all files 97.57 % statements,
  97.08 % branches, 98.33 % functions, 97.42 % lines. Coverage is measured on
  `src/shared/**` only, by the existing configuration.
- `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` with no errors.
- `pnpm test:integration`: `Test Files 14 passed | 1 skipped (15)`,
  `Tests 201 passed | 11 skipped (212)`; the skipped file is the real-ERP suite,
  which needs an ERP key.
- `pnpm test:container`: the migration image applied the 8 migrations including
  `20261205001417_contracts` ("All migrations have been successfully applied.")
  and printed `Production container smoke test passed.`

## Related artifacts

- Task: `docs/tasks/contracts.md`.
- Proposal: `openspec/changes/f21-contracts/proposal.md`.
- Specification: `openspec/changes/f21-contracts/specs/supply-contracts/spec.md`.
- Design: `openspec/changes/f21-contracts/design.md`.
- Tasks: `openspec/changes/f21-contracts/tasks.md`.
- ADR: Not applicable. The change adds one table and one module without
  changing an existing boundary or data contract: the table is additive and
  follows the naming of ADR 0002 and ADR 0004, it adds no dependency or
  provider, and it sets no new security or compatibility invariant (the role
  check reuses `requireRole`, RN-08). Its choices (calendar dates as `DATE`,
  payment terms as an array, state calculated on read) are local to the module,
  reversible by a corrective migration, and recorded in `design.md` D1–D7.

## Usage

```http
POST /contracts
Authorization: Bearer <manager session>
Content-Type: application/json

{
  "number": "CF-2027-001",
  "customerCode": "CLI-0001",
  "startDate": "2026-04-01",
  "endDate": "2027-03-31",
  "noticeDays": 60,
  "autoRenewal": false,
  "paymentTermDays": [30, 60, 90],
  "minimumMonthlyVolumeCents": 4500000,
  "hasAmendment": false
}
```

`GET /contracts?status=NOTICE_DUE&customerCode=CLI-0001` and
`GET /contracts/1` take the same manager session.

## Implementation notes

- The listing reads every contract and filters and sorts in memory, because the
  state depends on today; about one contract per customer is expected. Add
  pagination if it grows past a few thousand.
- With an amendment, the stored dates are the latest amendment's; with automatic
  renewal, the deadline is the last day to refuse the renewal. The manager
  confirms those dates; the API does not derive an end date from a term in
  months (card #19).
- Sample contract CF-2025-019 states only "12 months from signature"; the
  fixtures use 2026-12-09 as its end date. Its state is the same with
  2026-12-10.
