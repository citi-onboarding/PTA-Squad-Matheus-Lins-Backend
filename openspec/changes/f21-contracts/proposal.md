## Why

Supply contracts arrive as PDFs and sit in a folder, so contracts passed their
notice deadline without anyone noticing: 2 of the 6 current contracts did (PRD
4.1). The manager needs every contract with the state of its notice period to
decide in time whether to renew (F21, US-021, EP-09, RN-11). The triage review
(card #20) also needs a place to save the contract it confirms.

## What Changes

- New `Contract` table, created by a new migration. No existing table or column
  changes.
- `POST /contracts`: stores a contract the manager confirmed. It validates the
  fields, requires a known customer, refuses a repeated number with 409, and
  answers the contract with its notice deadline and state.
- `GET /contracts`: every stored contract, closest notice deadline first, with
  optional `status` and `customerCode` filters.
- `GET /contracts/:id`: one contract.
- The notice deadline (`endDate − noticeDays`, RN-11) and the state (`ON_TIME`,
  `NOTICE_DUE`, `NOTICE_OVERDUE`, `EXPIRED`) are calculated on every read, with
  today's date in America/Recife and 30 days of notice period for every
  customer (client meeting of 2026-12-02).
- Only the manager reaches these routes (RN-08): 401 without a session, 403 for
  sellers, finance, and admin.
- `paymentTermDays` is a list of instalment days (for example `[30, 60, 90]`),
  because the sample contracts have instalments.

Non-goals:

- Contract notices and "mark as handled" (F22, US-022).
- Editing or deleting a stored contract.
- Reading the PDF, proposing the contract, or computing an end date from a term
  in months (US-020, card #19), and the triage review screen (card #20).
- A foreign key to the triage document: the `Document` table does not exist yet
  (card #16), so `documentId` is stored as a plain optional integer.
- The portal screen (web repository, same feature) and pagination.

## Capabilities

### New Capabilities

- `supply-contracts`: storing confirmed supply contracts and listing them with
  their notice deadline and notice state, for the manager only.

### Modified Capabilities

None.

## Impact

- **API:** three new routes under `/contracts`, documented in the generated
  `openapi.json`. Existing routes do not change.
- **Database:** one new migration creating `Contract` with a unique `number`, a
  foreign key to `Customer.code`, and a foreign key to `User.id` (who saved it).
  The migration is additive and safe for deployed environments.
- **Security:** manager-only access enforced by the API (RN-08); the request
  body is never logged; errors use Problem Details without internal details.
- **Observability:** the existing request logging covers the routes; no new
  log line.
- **Business:** the manager sees which contracts need notice within 30 days and
  which already missed it, closest deadline first.
- **Documentation:** `docs/tasks/contracts.md`, `docs/changes/f21-contracts.md`,
  and the changes index.
- **Dependencies:** none added. Unblocks card #20 and F22.
