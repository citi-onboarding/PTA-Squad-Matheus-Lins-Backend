## Why

The churn model (F26, #25) must write one risk result per customer to the
portal database (ADR 0001, RN-18, RN-20), but no table holds it and no route
serves it. Managers need the customers at risk and a record of who was called
(F27, US-027), and the customer detail must show the risk band (US-004). The
dashboard (#26) and the manager app (#27) are due in week 3 and cannot wait for
the trained model, so the storage and API come first, with local sample data.

## What Changes

- Store churn risk results: one row per customer and calculation date, with
  probability, band (high, medium, low), main reason in Portuguese, and model
  version. The table is the contract with the model; no route writes risk.
- Store contacts with at-risk customers: customer, user, date, and an optional
  note of up to 500 characters. Contacts are append-only.
- Add the at-risk customers listing: latest calculation of each active
  customer, high and medium by default, highest probability first, filtered by
  band, seller, and segment, with seller, last purchase, revenue of the last 12
  months, calculation date, and the last contact the user may see.
- Add contact registration for a customer in the user's portfolio.
- Visibility (RN-08, meeting 2026-12-02): a seller sees only their portfolio
  and their own contacts; manager and finance see every customer and contact;
  admin is refused.
- Add `churnRisk` (band, main reason, calculation date, or null) to the
  customer detail. Existing fields are unchanged.
- Add a sample data script for local environments that refuses to run in
  production.

Out of scope: training and scoring (#25), screens (#26, #27), a contact
deadline alert (no fixed deadline, meeting 2026-12-02), editing or deleting
contacts, risk history, and pagination.

## Capabilities

### New Capabilities

- `churn-risk-follow-up`: storing churn risk results, listing customers at
  risk by portfolio, recording contacts, showing the risk band on the customer
  detail, and the local sample data.

### Modified Capabilities

None. The customer detail of F04 lives in the active change
`f04-customer-credit-api`, not yet in `openspec/specs/`; the new `churnRisk`
field is specified here, in `churn-risk-follow-up`.

## Impact

- **API**: adds `GET /churn-risks` and `POST /churn-risks/{customerCode}/contacts`;
  adds `churnRisk` to the `GET /customers/{code}` response (additive,
  non-breaking). Zod contracts and the generated `openapi.json` change together.
- **Database**: new additive migration with `ChurnRisk` and `ChurnContact`,
  with database checks for the probability range, a non-empty reason, and the
  note length, since the model writes directly to the table.
- **Security**: the API enforces portfolio and contact visibility (RN-08); a
  seller never receives another portfolio's customers or another user's
  contacts. Notes are never logged.
- **Business**: the manager sees who is at risk and whether the seller called;
  the band reaches the customer detail; #25, #26, and #27 are unblocked.
- **Observability**: no new logs or metrics; existing request logs apply.
- **Documentation**: task `docs/tasks/churn-risks.md`, change summary, and an
  ADR for the table as the contract between the model and the API.
