---
change_id: f27-churn-risks
date: 2026-12-04
status: in-progress
owners: [thiagoac07]
tags: [f27, us-004, us-026, us-027, churn, rn-08, rn-18, rn-20]
related_adrs: [ADR-0012]
openspec_change: openspec/changes/f27-churn-risks/
---

# Churn risk storage, at-risk customers, and contacts

## Objective

Give the churn model (#25) a table to write its results to, and give the
manager and the sellers the customers at risk, a contact log, and the risk band
on the customer detail (F27, US-004, US-026, US-027), so the dashboard (#26) and
the manager app (#27) can be built on local sample data before the model exists.

## Change made

- New migration `20261204232626_churn_risks`: enum `ChurnBand`, tables
  `ChurnRisk` (unique per customer and calculation time) and `ChurnContact`,
  foreign keys to `Customer` and `User` with `ON DELETE RESTRICT`, and three
  checks the model cannot bypass: probability between 0 and 1, non-blank main
  reason, note of at most 500 characters.
- New module `src/modules/churn-risks/`:
  - `GET /churn-risks?band=&sellerCode=&segment=` and
    `POST /churn-risks/{customerCode}/contacts`, behind `requireAuth` and
    `requireRole("SELLER", "MANAGER", "FINANCE")`.
  - The repository picks the latest result per customer with a `groupBy` on
    `_max(calculatedAt)` over ACTIVE customers in scope, then reads those exact
    rows; the service applies the band filter after that choice, sorts, and
    joins last purchase, 12-month revenue, seller name, and the last visible
    contact. All reads share one `RepeatableRead` transaction.
  - `buildSampleChurnRisks`, `assertSampleAllowed`, and `seedChurnSample`, with
    `scripts/seed-churn-sample.ts` (`pnpm db:seed:churn`).
- `customers`: the repository reads the latest `ChurnRisk` and
  `GET /customers/{code}` adds `churnRisk`; after merging `main`, the F03
  refresh answer `POST /customers/{code}/refresh` shares that detail.
- `ml/README.md`: section "Churn results written to the portal (F27 contract)"
  for the scoring job (#25).
- `openapi.json` regenerated: new schemas `ChurnRiskList`, `ChurnRiskItem`,
  `ChurnLastContact`, `ChurnContact`, `ChurnContactUser`, `ChurnProblem`, and
  `CustomerChurnRisk` on `CustomerDetail`.

## Resulting behavior

- The listing returns, for each ACTIVE customer with a result, only its latest
  result; by default `HIGH` and `MEDIUM`, or the one `band` requested, highest
  probability first, then customer code.
- A customer whose latest result is `LOW` does not appear by default, even with
  an older `HIGH`. `INACTIVE` and `BLOCKED` customers never appear.
- `sellerCode` and `segment` are trimmed exact filters, combined with the
  seller's portfolio; a seller filtering by another seller gets an empty list.
  An invalid band or a blank filter answers 400.
- Each item carries seller code and the name of the seller user with that code
  (lowest id when shared, null when none), band, probability, main reason,
  calculation time, last purchase (latest receivable issue date, or null), the
  sum of receivables of both sources issued in the 12 months before the request,
  and the last contact the user may see (or null).
- A seller sees only their portfolio and only the contacts they recorded;
  manager and finance see every customer and every contact.
- A contact is recorded at the server time, with the note trimmed, blank as
  null, and over 500 characters refused with 400. Unknown customers and customers
  outside a seller's portfolio answer 404. There is no edit or delete route.
- Admin and sellers without a seller code get 403 on both routes; no session
  gets 401.
- `GET /customers/{code}` carries `churnRisk { band, mainReason, calculatedAt }`
  of the latest result, or null; its other fields and errors are unchanged.
- `pnpm db:seed:churn` writes two results one week apart per ACTIVE customer,
  model version `local-sample`, anchored to Monday 06:00 Recife time of the
  current week, so reruns in the same week write nothing new. It stops with
  `NODE_ENV=production` before the first query.

## Impact

- **API**: two new routes and a new, always-present `churnRisk` field on the
  customer detail. Additive; no existing field or status changes.
- **Database**: one additive migration; no existing table changes. Rollback is
  a corrective migration dropping the two tables and the enum.
- **Churn model (#25)**: writes rows to `ChurnRisk` with plain SQL; the checks
  and the unique key reject invalid or repeated rows (ADR 0012).
- **Screens (#26, #27)**: can read the listing, contacts, and band from local
  sample data now.
- **Security**: authorization stays in the API (RN-08); 404 instead of 403 on the
  contact route keeps sellers from probing other portfolios. Notes are never
  logged; request logs are unchanged.
- **Compatibility**: F26 (`f26-churn-features`, merged into `main`) touches no
  schema. After it rewrote the churn section of `ml/README.md`, this change
  added the section "Churn results written to the portal (F27 contract)".
  F03 (`f03-customer-refresh`, merged into `main`) answers the refresh with the
  same customer detail, so `POST /customers/{code}/refresh` carries `churnRisk`
  as well.

## Validations executed

- `pnpm format:check`: `All matched files use Prettier code style!`
- `pnpm verify` (typecheck, lint, test, architecture, spec validation, OpenAPI,
  skills): `Test Files 37 passed (37)`, `Tests 689 passed (689)`; architecture
  `Tests 3 passed (3)`; `openspec validate` `Totals: 16 passed, 0 failed (16
items)`; `openapi:check` and `skills:check` clean. A first run failed only on
  an empty, untracked local folder `openspec/changes/f03-customer-refresh/` left
  by a branch switch (zero files, absent from Git and CI); it was removed and
  the run passed.
- `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` with no errors.
- `pnpm test:coverage`: `Tests 689 passed (689)`; all files 97.57 % statements,
  97.08 % branches, 98.33 % functions, 97.42 % lines (coverage measures
  `src/shared`, which this change does not touch).
- `pnpm test:integration` (Testcontainers PostgreSQL): `Test Files 15 passed
(15)`, `Tests 223 passed (223)`; the F27 file
  `src/app/churn-risks.integration.test.ts`: `Tests 18 passed (18)`. The
  final run after the review fixes had `Tests 1 failed | 222 passed (223)`: the
  failure was `erp-client.integration.test.ts`, which calls the real ERP over
  the network and is untouched by this change; rerun alone it passed
  `Tests 11 passed (11)` twice.
- `pnpm test:container`: `All migrations have been successfully applied.` and
  `Production container smoke test passed.` (run with the local compose API
  stopped, since both publish port 3001).
- `pnpm exec openspec validate f27-churn-risks --strict`: `Change
'f27-churn-risks' is valid`.
- Red: 52 unit and HTTP tests failed on assertions against stubs (500 instead
  of the expected status, "Not implemented", missing `churnRisk`); 11 of 18
  integration tests failed the same way. The 7 that passed exercise the
  database checks and unique key, which the Red migration step created.
- Mutations of the repository, each caught by the integration file: dropping
  the ACTIVE filter failed 4 tests; dropping the 12-month window, reversing the
  contact order, showing every contact to a seller, dropping the portfolio, and
  naming the seller by highest id failed 1 each. Removing the three checks from
  the migration failed all six rejection tests, after a fix that gives each case
  its own calculation time (before it, two cases passed on the duplicate key).
- `citi-review-change` against `main`: one traceability finding, fixed
  spec-first. The rule "no API route writes risk results" had no scenario or
  test, and five tests had no scenario (contact edit and delete, unknown
  customer on insert, non-text note, trimmed filters, unknown customer for the
  manager). Scenarios were added for all six, plus a test answering 404 to POST,
  PUT, PATCH, and DELETE on `/churn-risks` and `/churn-risks/{customerCode}`;
  a temporary `POST /churn-risks` route made it fail, proving it.
- Local run of `pnpm db:seed:churn`: refused with `NODE_ENV=production` (exit 1,
  0 rows); then `sample churn results in place: 208` twice for 104 active
  customers, 208 rows after both runs; latest bands 35 `HIGH`, 35 `MEDIUM`,
  34 `LOW`.

- After merging `main` (F03, F26) on 2026-12-05: `pnpm verify`
  `Tests 712 passed (712)`, `openspec validate` `Totals: 18 passed, 0 failed (18
items)`; `pnpm test:coverage` `Tests 712 passed (712)`; `pnpm build` clean;
  `pnpm test:integration` `Test Files 16 passed (16)`, `Tests 232 passed (232)`;
  `pnpm format:check` clean. No migration changed in the merge.

## Related artifacts

- Task: `docs/tasks/churn-risks.md`
- Proposal: `openspec/changes/f27-churn-risks/proposal.md`
- Specification: `openspec/changes/f27-churn-risks/specs/churn-risk-follow-up/spec.md`
- Design: `openspec/changes/f27-churn-risks/design.md`
- Tasks: `openspec/changes/f27-churn-risks/tasks.md`
- ADRs: [ADR 0012](../adr/0012-churn-risk-table-contract.md),
  [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md),
  [ADR 0001](../adr/0001-repository-structure.md)

## Usage

- Local sample data: with the database migrated, run `pnpm db:seed:churn`.
- List: `GET /churn-risks`, optionally `?band=LOW`, `?sellerCode=V01`,
  `?segment=Construtora`.
- Record a contact: `POST /churn-risks/{customerCode}/contacts` with
  `{ "note": "..." }` or an empty body.
- The model writes one row per customer and calculation time to `ChurnRisk`
  (`customerCode`, `calculatedAt`, `probability`, `band`, `mainReason`,
  `modelVersion`); see ADR 0012.

## Implementation notes

- No pagination: about 120 customers; `items` leaves room for a cursor later.
- The 12-month window starts at the same instant one calendar year before the
  request (UTC), inclusive.
- Sample rows stay in the table until removed; they are marked
  `modelVersion = "local-sample"` and the newest real result of a customer
  replaces them in the listing by calculation time.
- The six gaps the card left open (active means `ACTIVE`; revenue from
  receivables; seller name from the seller user; server-time contacts; seller,
  manager, and finance may record contacts, also without a result; one band per
  request) were decided on 2026-12-04 under the owner's delegation.
