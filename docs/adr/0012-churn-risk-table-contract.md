---
title: ADR-0012
status: proposed
date: 2026-12-04
owners: [thiagoac07]
tags: [f27, us-026, us-027, churn, rn-18, rn-20, data-contract]
supersedes: null
superseded_by: null
---

# 0012: The ChurnRisk table is the write contract between the churn model and the API

## Context

ADR 0001 places the churn model in Python under `ml/`, writing one risk result
per customer to the portal database while the API only reads it (RN-18, RN-20).
It did not define what that result looks like. Four pieces of work now depend on
it at once: the model (#25) writes results weekly, the API (F27) serves the
customers at risk and the band on the customer detail (US-004, US-027), and the
dashboard (#26) and manager app (#27) read that API. The model is written in
another language, by another person, and is not yet trained, so the screens must
be built on sample data first. Once the model writes rows in production, the
shape is expensive to change: a rename breaks the Python writer, the API, and
both screens together.

## Decision

The `ChurnRisk` table in the portal database is the only interface between the
model and the API.

- One row per customer and calculation time: `customerCode` (foreign key to
  `Customer.code`), `calculatedAt`, `probability`, `band` (`HIGH`, `MEDIUM`,
  `LOW`), `mainReason` (plain-language Portuguese), and `modelVersion`;
  `createdAt` is filled by the database.
- The database enforces the contract, so a writer that bypasses Prisma cannot
  store what the API could not serve: unique `(customerCode, calculatedAt)`,
  `probability` between 0 and 1, `mainReason` not blank, and the customer must
  exist.
- Results are appended, never overwritten: each run adds rows with a new
  `calculatedAt`, and the API always serves the latest row per customer. The
  band filter applies to that latest row.
- No API route creates, changes, or deletes risk rows. The model owns writing;
  the API owns reading and authorization (RN-08).
- Sample rows for local development carry `modelVersion = "local-sample"` and
  are written only by `pnpm db:seed:churn`, which refuses production.
- A change to these columns or rules goes through a new migration and a new ADR.

## Consequences

### Positive

- The model, the API, and the screens can be built in parallel against one
  stable shape; the screens already run on sample data.
- Invalid or repeated results fail at write time, in the model's run, instead of
  surfacing later as wrong data on a screen.
- Keeping every run gives a history for checking the model against later
  behavior, at no extra cost to the API, which reads only the latest row.

### Negative

- The Python writer is coupled to table and column names; a schema change needs
  coordinated changes in `ml/` and in the API.
- The table grows by one row per customer per run (about 120 a week); old rows
  are never removed by this decision.
- The model needs write access to the portal database, which the deployment must
  grant to that job only.

## Alternatives considered

### A write endpoint in the API for the model

The model would post results over HTTP. It adds authentication for a machine
client, a route that must never be exposed to users, and a running API during
scoring, for a batch job that already reads the same database (ADR 0001).

### A CSV file imported by the API

The model would write a file and the API would import it. It adds a second
format and an import step that can fail silently or partially, and the database
checks would have to be duplicated in the importer.

### One row per customer, overwritten each run

Simpler reads, but every run erases the previous result, so there is no way to
compare predictions with what customers later did, and a failed run can leave a
mix of old and new rows with no calculation time to tell them apart.

## References

- [ADR 0001](0001-repository-structure.md): churn model inside the backend, writing to the portal database.
- OpenSpec change `openspec/changes/f27-churn-risks/` and `docs/changes/f27-churn-risks.md`.
- Migration `prisma/migrations/20261204232626_churn_risks/migration.sql`.
- PRD v1.1: US-004, US-026, US-027, RN-08, RN-18, RN-20.
