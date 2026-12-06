---
title: Supply contracts API (F21)
date: 2026-12-04
owners: [thiagoac07]
tags: [f21, us-021, contracts, rn-08, rn-11]
related_specs: [openspec/changes/f21-contracts/specs/supply-contracts/spec.md]
related_adrs: []
---

# Supply contracts API (F21)

## Objective

Supply contracts arrive as PDFs and sit in a folder, so 2 of the 6 current
contracts passed their notice deadline unnoticed (PRD 4.1). The manager must see
every contract with the state of its notice period and decide in time whether to
renew (US-021, EP-09). The portal stores the confirmed contract and calculates
the notice deadline (RN-11) and the state on every read.

## Scope

### Included

- A new `Contract` table, added by a new migration.
- `POST /contracts`: stores a contract the manager confirmed and answers it with
  its notice deadline and state.
- `GET /contracts?status=&customerCode=`: every stored contract, closest notice
  deadline first.
- `GET /contracts/:id`: one contract.
- The notice deadline and the state are calculated by code on every read, never
  stored.

### Out of scope / Non-goals

- Contract notices and "mark as handled" (F22, US-022, Should).
- Editing or deleting a stored contract.
- Reading the PDF and proposing the contract (card #19, US-020).
- The triage review screen that will call `POST /contracts` (card #20).
- Calculating the end date from a term in months (US-020, card #19).
- A link to the triage document: the `Document` table does not exist yet (card
  #16); `documentId` is stored without a foreign key.
- The portal screen (web repository, same feature).
- Pagination.

## Rules and contract

| Item            | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields          | Body of `POST /contracts`: `number` (string, trimmed, 1 to 50 characters), `customerCode` (string, trimmed, 1 to 20 characters), `startDate` and `endDate` (calendar dates `YYYY-MM-DD`), `noticeDays` (integer, 0 to 3650), `autoRenewal` (boolean), `paymentTermDays` (1 to 12 integers from 1 to 365, strictly ascending, for example `[30, 60, 90]`), `minimumMonthlyVolumeCents` (integer cents, 0 to 2147483647), `hasAmendment` (boolean), `documentId` (positive integer or null, optional, default null). Stored by the server: `id`, `createdByUserId` (session user), `createdAt` (server clock). Response adds `customerName`, `noticeDeadline` (`YYYY-MM-DD`), `status`, and `createdBy { id, name }`. |
| Notice deadline | `noticeDeadline = endDate − noticeDays` calendar days (RN-11). With an amendment, the stored dates are the latest amendment's; with automatic renewal, the deadline is the last day to refuse the renewal. Both are the same formula.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| State           | `today` is the current calendar date in America/Recife. `EXPIRED` ("Vencido") when `endDate < today`; otherwise `NOTICE_OVERDUE` ("Prazo de aviso vencido") when `noticeDeadline < today`; otherwise `NOTICE_DUE` ("Avisar até [noticeDeadline]") when `noticeDeadline − today ≤ 30` days; otherwise `ON_TIME` ("Em dia"). 30 days for every customer (meeting of 2026-12-02). A deadline of today is `NOTICE_DUE`; an end date of today is not `EXPIRED`.                                                                                                                                                                                                                                                          |
| Uniqueness      | `number`, compared exactly after trimming. A repeated number answers 409 and stores nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Listing         | Every contract, sorted by `noticeDeadline` ascending, then `number` ascending. `status`: one of `ON_TIME`, `NOTICE_DUE`, `NOTICE_OVERDUE`, `EXPIRED`. `customerCode`: exact. An empty result is 200 with `items: []`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Update          | Not applicable: a stored contract does not change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Deletion        | Not applicable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Errors          | 400 for an invalid body, query, or id, and for `endDate` before `startDate`; 401 without a valid session; 403 for every role other than MANAGER ("Você não tem acesso a esta página"); 404 for an unknown customer on `POST` and an unknown contract on `GET /contracts/:id`; 409 for a repeated number. Problem Details for every error.                                                                                                                                                                                                                                                                                                                                                                           |

## Acceptance criteria

- [x] Given a contract ending on 2027-03-31 with 60 days of notice, when it is stored, then its notice deadline is 2027-01-30.
- [x] Given today 2026-12-03 and a notice deadline on 2027-01-10, when the manager lists contracts, then the state is `ON_TIME`.
- [x] Given a notice deadline on 2026-12-20, then the state is `NOTICE_DUE` with that deadline.
- [x] Given a notice deadline on 2026-12-01 and an end date on 2026-12-31, then the state is `NOTICE_OVERDUE`.
- [x] Given an end date on 2026-11-30, then the state is `EXPIRED`.
- [x] Given the 6 sample contracts stored and today 2026-12-03, when the manager lists contracts, then each has the state of the answer key below, closest deadline first.
- [x] Given a seller, finance, or admin user, when they call any contract route, then the API answers 403; without a session, 401.
- [x] Given a contract number already stored, when it is posted again, then the API answers 409 and nothing changes.
- [x] Given an end date before the start date or an invalid field, when it is posted, then the API answers 400.
- [x] Given an unknown customer code, when a contract is posted, then the API answers 404; given an unknown id, `GET /contracts/:id` answers 404.
- [x] Given a state or customer filter, when the manager lists contracts, then only matching contracts return.

Answer key for the 6 sample contracts, today 2026-12-03:

| Number      | Customer                    | Term                                       | Notice | Deadline   | State            |
| ----------- | --------------------------- | ------------------------------------------ | ------ | ---------- | ---------------- |
| CF-2025-011 | Materiais Belo Jardim       | 2025-11-01 to 2026-10-31                   | 30     | 2026-10-01 | `EXPIRED`        |
| CF-2025-014 | Construtora Maracatu        | 2025-12-01 to 2026-11-30                   | 30     | 2026-10-31 | `EXPIRED`        |
| CF-2025-019 | Construções Ipojuca         | 2025-12-10 to 2026-12-09                   | 15     | 2026-11-24 | `NOTICE_OVERDUE` |
| CF-2026-002 | Construções Sobral          | 2026-01-15 to 2027-01-14                   | 30     | 2026-12-15 | `NOTICE_DUE`     |
| CF-2026-005 | Serviços Elétricos Palmares | 2026-03-01 to 2027-02-28, auto renewal     | 60     | 2026-12-30 | `NOTICE_DUE`     |
| CF-2025-016 | Comercial Surubim           | 2025-11-16 to 2027-05-15 (first amendment) | 30     | 2027-04-15 | `ON_TIME`        |

## Technical constraints

- A pure function calculates the deadline and the state, tested at the edges: 30 and 31 days, deadline today, end date today.
- A new module `src/modules/contracts/` (routes, schemas, service, repository), registered in `src/app/create-app.ts` behind `requireAuth`; modules do not import other modules.
- A new migration creates only the `Contract` table; no existing table or column changes. The back-relations added to `Customer` and `User` in `schema.prisma` create no column.
- Zod validates body, query, params, and responses; the same schemas generate `openapi.json`.
- Errors use Problem Details; no internal error reaches the client. Request bodies are not logged.
- HTTP tests with an injected repository and integration tests against Postgres (Testcontainers), including the 6 sample contracts.
- No new dependency.

## Context and references

- PRD v1.1: US-021, US-020 (same fields), RN-08, RN-11, sections 4.2, 6.2, 10.1 and the data model ("Contrato").
- Client meeting of 2026-12-02: 30 days of notice for every customer.
- The 6 sample contracts from `Materiais-desafio-DistriLux.zip` (answer key above).
- `src/shared/http/require-role.ts`, `src/modules/customers/` (module pattern).
- Web counterpart: `PTA-Squad-Matheus-Lins-web`, change `f21-contracts`.
- Unblocks card #20 (triage review saves the contract) and F22 (contract notices).

## Pending decisions

None. Resolved by the task owner on 2026-12-04:

- `paymentTermDays` is a list of integers, because the sample contracts have
  instalments (28; 30/60; 30/60/90). The task text named a single integer.
- `documentId` is an optional integer without a foreign key until the `Document`
  table exists (card #16).
- The sample contract CF-2025-019 states only "12 months from signature"
  (2025-12-10); the answer key uses 2026-12-09 as its end date. Its state is
  `NOTICE_OVERDUE` with 2026-12-10 too.
