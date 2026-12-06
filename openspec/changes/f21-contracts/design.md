## Context

See `proposal.md` for the motivation and `specs/supply-contracts/spec.md` for
the behavior.

- No contract data exists: no table, module, or route. The PRD data model lists
  the fields ("Contrato"), and US-020 (card #19) proposes the same fields from a
  PDF.
- Modules must not import other modules; shared rules live in `src/shared`.
  `requireRole` (`src/shared/http/require-role.ts`) already answers 403 with
  "Você não tem acesso a esta página".
- `src/modules/customers` is the closest pattern: a router guarded by role, a
  service over an injected repository, an injected clock, and responses parsed
  with their schema before sending (a mismatch is a logged 500).
- `src/shared/customer-credit.ts` already counts civil days in America/Recife,
  but the helper is private to the credit rule.
- The volume is small: 6 contracts today, about 120 customers.

## Goals / Non-Goals

**Goals:**

- One pure function for the deadline and the state, tested at the edges and
  reused later by F22 notices.
- Race-safe uniqueness of the contract number.
- An additive migration that touches no existing table.

**Non-Goals:**

- No stored state, no scheduled job: the state depends on today and is
  calculated on read.
- No change to the customers, orders, or auth modules.

## Decisions

### D1. A new `contracts` module guarded by role at the router

`src/modules/contracts/` holds `contracts.routes.ts`, `contracts.schemas.ts`,
`contracts.service.ts`, `contracts.repository.ts`, and `contract-notice.ts`
(the pure rule). `createContractsRouter` applies `requireAuth` and
`requireRole("MANAGER")` to every route, so a refused role gets 403 before its
body or query is validated, and nothing is read or written. `createApp` registers
it at `/contracts` with a `contractRepository` test override and the shared
clock, like the other modules.

- Alternative: checking the role inside the service. Rejected: the router guard
  is the project's pattern and keeps 403 independent of the input.

### D2. Calendar dates as `DATE` columns and `YYYY-MM-DD` strings

`startDate` and `endDate` are Postgres `DATE` columns (`@db.Date`). The API
reads and writes them as `YYYY-MM-DD`; Zod rejects impossible dates such as
2026-02-30. Inside the code a calendar date is a whole day number (days since
1970-01-01, UTC), so `noticeDeadline = endDay − noticeDays` and the day
differences are plain integer arithmetic with no timezone or daylight-saving
effect.

- Alternative: date-times at midnight. Rejected: a timezone shift turns
  2026-12-15 into 2026-12-14 on some clients, and RN-11 is about calendar days.

### D3. Today from the Recife calendar, in the contract rule

`contract-notice.ts` exports `noticeDeadline(endDate, noticeDays)` and
`contractStatus({ endDate, noticeDeadline }, today)` over day numbers, and
`recifeToday(now)`, which reads the calendar date of `now` in America/Recife
with `Intl.DateTimeFormat`, as `customer-credit.ts` does. The service gets `now`
from the injected clock, so tests fix today.

- Alternative: export the private helper from `customer-credit.ts`. Rejected for
  this change: it would change a file owned by the credit rule (F04/F06) for a
  five-line helper. If a third rule needs it, move it to `src/shared`.

### D4. State, filters, and order are applied after reading

The repository returns every contract with the customer's legal name and the
creator's name. The service calculates the deadline and the state, filters by
`status` (and `customerCode`, which the repository also applies), and sorts by
deadline and number.

- Alternative: a SQL expression or view for the state. Rejected: the state
  depends on today, the rule would live in two languages, and the volume does
  not need it.

### D5. Payment terms as an integer array

`paymentTermDays` is a Postgres `INTEGER[]` (`Int[]`), for example `{30,60,90}`.
Zod requires 1 to 12 values from 1 to 365, strictly ascending.

- Alternative: one integer, as the task text named it. Rejected by the task
  owner: 4 of the 6 sample contracts have instalments, and one number loses
  them.
- Alternative: a child table or free text. Rejected: a child table adds a join
  for a list read whole; free text cannot be validated.

### D6. Uniqueness and foreign keys enforced by the database

`number` has a unique index; `customerCode` references `Customer.code` and
`createdByUserId` references `User.id`, both `ON DELETE RESTRICT`. No separate
lookup checks the customer before inserting. The insert maps a unique
violation (Prisma `P2002`) to 409 and a customer foreign-key violation (`P2003`)
to 404, so two concurrent posts of one number store one contract. `documentId`
is a nullable integer without a foreign key until the `Document` table exists
(card #16). The back-relations added to `Customer` and `User` in
`schema.prisma` create no column.

### D7. Responses parsed with their schema

The contract answer and the list are parsed with their Zod schemas before
sending, as in the customers module; a mismatch becomes a logged 500. The same
schemas generate `openapi.json`.

### ADR evaluation

Deferred to `citi-close-change`, with the criteria of `docs/adr/README.md`. The
decisions above are local to the new module and reversible except the new
table, which is additive.

## Risks / Trade-offs

- [The answer key depends on today] → tests fix the clock at 2026-12-03 in
  Recife.
- [Card #19 may propose a different payment-term shape] → the field name and
  shape are documented in the OpenAPI contract and in `docs/tasks/contracts.md`;
  the owners of #19 and #20 are told.
- [Reading every contract for each list] → about one contract per customer;
  revisit with pagination if it grows past a few thousand.
- [A contract's customer may later leave the ERP] → the foreign key with
  `RESTRICT` keeps the contract readable; the ERP sync does not delete
  customers.

## Migration Plan

One new migration creating `Contract` with its unique index and foreign keys.
It is additive and needs no backfill. Rollback is reverting the PR; the table
can be dropped by a corrective migration if the feature is withdrawn, since no
other table references it.
