---
title: "Triage: download the stored PDF (F18, for web card #20)"
date: 2026-12-08
owners: [FlavioNorberto]
tags: [f18, us-018, rn-08, rn-10, documents]
related_specs:
  [openspec/changes/f18-document-file/specs/document-triage/spec.md]
related_adrs: [ADR-0015]
---

# Triage: download the stored PDF (F18, for web card #20)

## Objective

The portal's triage screen (web card #20, US-018 to US-020) must show the PDF
next to what the agent read, so a person checks the result against the original
before confirming it (RN-10). The API stores the PDF on upload but never returns
it: the listing and the detail leave it out on purpose. This task adds one
read-only route that returns the stored file to the people allowed to see the
document. Approved on 2026-12-08 as an exception to card #20's "no API change".

## Scope

### Included

- `GET /documents/:id/file`: the stored PDF exactly as uploaded, as
  `application/pdf`, shown inline, with its file name.
- The same visibility as `GET /documents/:id`: a seller only their own uploads,
  the manager every document, finance and administrators refused (RN-08).
- The file is returned in every status (RECEIVED, PROCESSING, DONE, UNREADABLE,
  FAILED).
- OpenAPI registration and a regenerated `openapi.json`.

### Out of scope / Non-goals

- Changing the listing or the detail: they still never return the PDF.
- Thumbnails, page images, text extraction, or range requests.
- Storage outside the database, signed URLs, or public links.
- Any change to the agent, the triage, or the web portal (done in the web
  change `f18-document-triage`).

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Path `id`: positive integer. Answer body: the stored bytes. Headers: `Content-Type: application/pdf`, `Content-Length`, `Content-Disposition: inline` with the file name (an ASCII fallback and the UTF-8 `filename*`), `Cache-Control: private, no-store`. |
| Uniqueness | Not applicable.                                                                                                                                                                                                                                             |
| Listing    | Not applicable.                                                                                                                                                                                                                                             |
| Update     | Not applicable.                                                                                                                                                                                                                                             |
| Deletion   | Not applicable.                                                                                                                                                                                                                                             |
| Errors     | 400 for an invalid id; 401 without a valid session; 403 for finance and administrators; 404 for an unknown document and for another seller's document, with the same answer (RN-08). Problems use `application/problem+json`, as the other document routes. |

## Acceptance criteria

- [ ] Given a seller who uploaded a PDF, when they request its file, then they receive 200 with the same bytes, `application/pdf`, inline with the file name.
- [ ] Given the manager, when she requests the file of a seller's document, then she receives 200 with the file.
- [ ] Given a seller, when they request the file of another seller's document, then they receive 404, the same as for an unknown id.
- [ ] Given finance or an administrator, when they request a file, then they receive 403.
- [ ] Given no session, when the file is requested, then the answer is 401.
- [ ] Given an invalid id, when the file is requested, then the answer is 400.
- [ ] Given a document still PROCESSING or one that ended FAILED, when its uploader requests the file, then they receive it.
- [ ] Given a file name with accents, when the file is returned, then `Content-Disposition` carries it as UTF-8 and a safe ASCII fallback.
- [ ] Given any file answer, when it is sent, then it is not cached by shared caches (`private, no-store`).

## Technical constraints

- Zod for the path parameter and OpenAPI from the same schemas.
- The `documents` module only; no module imports another.
- The repository reads the content only for this route; the existing reads keep
  leaving it out.
- Never log the file content or its name.
- HTTP tests with in-memory repositories; an integration test on Testcontainers
  Postgres for the new repository read.

## Context and references

- PRD US-018 to US-020, section 10.1; RN-08, RN-10.
- `src/modules/documents` (F23 #16, F18 #17); ADR 0015.
- Web change `f18-document-triage` (card #20), which consumes this route.

## Pending decisions

None.
