## Context

See proposal.md for the motivation and specs/churn-risk-follow-up/spec.md for
the behavior. `Customer` holds `code`, `legalName`, `segment`, `sellerCode`, and
`status`; `Receivable` holds `issuedAt` and `amountCents` from both the ERP and
the legacy spreadsheets; `User` holds `name`, `role`, and `sellerCode`. The
portfolio rule lives in `src/shared/customer-portfolio.ts` (ADR 0008). ADR 0001
says the churn model, in Python under `ml/`, writes one result per customer to
the portal database and the API only reads it. Eduardo's `f26-churn-features`
branch builds the training dataset and touches no schema.

## Goals / Non-Goals

**Goals:**

- A table the Python model can write with plain SQL, whose own checks reject
  bad rows, so the API never serves an impossible probability or blank reason.
- One portfolio rule for listing, contacts, and the detail.
- Additive contract change only: existing `CustomerDetail` consumers keep working.

**Non-Goals:**

- No scoring or write path for risk in the API.
- No pagination: about 120 customers in total.

## Decisions

1. **New module `src/modules/churn-risks/`.** It holds the listing and the
   contacts (`churn-risks.routes.ts`, `.service.ts`, `.repository.ts`,
   `.schemas.ts`), mounted at `/churn-risks` behind `requireAuth` and
   `requireRole("SELLER", "MANAGER", "FINANCE")`. The customer detail reads the
   latest result through its own `customers.repository.ts`, because modules do
   not import modules. _Alternative:_ put everything in `customers` — rejected:
   contacts and the at-risk listing are a different capability with their own
   routes, and the module would grow a second responsibility.

2. **Schema.** `enum ChurnBand { HIGH MEDIUM LOW }`.
   `ChurnRisk { id, customerCode → Customer.code, calculatedAt, probability Float,
band ChurnBand, mainReason, modelVersion, createdAt }` with
   `@@unique([customerCode, calculatedAt])`.
   `ChurnContact { id, customerCode → Customer.code, userId → User.id,
contactedAt @default(now()), note? }` with `@@index([customerCode, contactedAt])`.
   Relations use `onDelete: Restrict`, like the other customer tables. The
   migration adds `CHECK` constraints: `probability BETWEEN 0 AND 1`,
   `btrim("mainReason") <> ''`, and `char_length(note) <= 500`. _Alternative:_
   `Decimal(5,4)` for the probability — rejected: the model emits floats, the
   API only sorts and returns it, and `Float` maps to a JS number without
   conversion.

3. **Latest result per customer, then the band filter.** The repository reads
   the latest `calculatedAt` per customer with `groupBy` (`_max`), restricted by
   the customer filters (`status = ACTIVE`, portfolio, `sellerCode`, `segment`),
   then reads those exact rows and keeps the requested bands. Filtering the band
   before choosing the latest row would let an old `HIGH` hide a newer `LOW`.
   _Alternative:_ raw SQL with `DISTINCT ON` — rejected: one query instead of
   two, but it bypasses the generated types for a table of a few thousand rows.

4. **Item enrichment in batch queries.** For the listed customers the repository
   runs: receivables `groupBy` with `_max(issuedAt)` (last purchase, all time),
   receivables `groupBy` with `_sum(amountCents)` where `issuedAt >= since`
   (revenue), sellers by `sellerCode` (`role = SELLER`, lowest id wins when two
   users share a code), and the contacts ordered by `contactedAt DESC, id DESC`,
   limited to the user's own when the user is a seller; the service keeps the
   first contact per customer. `since` is the request time minus 12 calendar
   months, computed by the service from the injected clock. All reads run in one
   `RepeatableRead` transaction, as `customers` does.

5. **Access.** `customerPortfolio(principal)` gives `string` (seller), `null`
   (manager, finance), or `undefined` (refused → 403). For contacts, the service
   loads the customer by code and answers 404 when it is missing or when
   `canAccessCustomer` fails; 404 instead of 403 so a seller cannot probe other
   portfolios' codes. The detail keeps its 403 rule unchanged.

6. **Contacts.** `contactedAt` comes from the injected clock, not from the
   client, so the record cannot be back-dated. The body schema trims the note,
   maps blank to null, and rejects more than 500 characters with 400 before the
   database check is reached.

7. **Sample data.** `scripts/seed-churn-sample.ts` (`pnpm db:seed:churn`)
   checks `NODE_ENV` before opening the database. A pure function in the module,
   `buildSampleChurnRisks(customers, now)`, produces two results per active
   customer one week apart, spreading the latest bands by customer position, with
   `modelVersion = "local-sample"`; the script upserts them on
   `(customerCode, calculatedAt)`, so reruns do not duplicate. _Alternative:_
   extend `prisma/seed.ts` — rejected: that seed creates users and may run in
   other environments.

8. **ADR.** The table as the contract between `ml/` and the API is
   cross-cutting (two languages, #25, #26, #27) and hard to reverse once the
   model writes to it. ADR 0012 records it at Consolidation.

## Risks / Trade-offs

- [The model writes rows the API cannot serve] → database checks reject them at
  write time; the response schema still validates every item.
- [Two seller users share a seller code] → the lowest id names the seller; each
  still sees only their own contacts, as the spec requires.
- [#25 picks other column names] → the ADR and `ml/README.md` state the table
  as the contract; a change goes through a new migration and ADR.
- [Sample data reaches production] → the script refuses `NODE_ENV=production`
  and its rows carry `modelVersion = "local-sample"`.

## Migration Plan

One new migration, additive only: two tables, one enum, indexes, and checks. No
existing table changes. Rollback: drop the two tables and the enum in a
corrective migration; no other data depends on them.
