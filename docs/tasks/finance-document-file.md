---
title: Finance opens the PDF of documents forwarded to it
date: 2026-12-10
owners: [thiagoac07]
tags: [f24, us-024, rn-08, rn-19, documents, sprint-3]
related_specs:
  [
    openspec/changes/archive/2026-12-10-f24-finance-document-file/specs/document-forwarding/spec.md,
  ]
related_adrs: []
---

# Finance opens the PDF of documents forwarded to it

Task #44 of the Sprint 3 release guide (F24, US-024, Should), due 2026-12-11,
continuation of #41. This file covers the backend part. The web part ("Abrir
PDF" in Documentos recebidos) waits for web PR #21, which brings the triage PDF
viewer (#20) and `requestBlob` to `develop` (user's choice of 2026-12-10).

## Objective

Finance opens the original PDF of a document forwarded to it, to handle a
charge or a payment slip with amount, due date, and bank data, without asking
whoever forwarded it for the file (US-024). Today finance only reads the name,
the summary, and the note in Documentos recebidos.

## Scope

### Included

- Backend: `GET /documents/:id/file` and `GET /documents/:id` open to FINANCE
  only when the document has `forwardedTo = FINANCE`.
- Web: "Abrir PDF" on each item of Documentos recebidos, with the triage PDF
  viewer (#20) - **pending web PR #21**.

### Out of scope / Non-goals

- Changing the manager's access (she already opens any document through the
  triage).
- Editing, confirming, or forwarding the document again by finance.

## Rules and contract

| Item       | Definition                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | Not applicable                                                                                                                                                |
| Uniqueness | Not applicable                                                                                                                                                |
| Listing    | Not applicable (the inbox of #41 is unchanged).                                                                                                               |
| Update     | Not applicable (finance only reads).                                                                                                                          |
| Deletion   | Not applicable                                                                                                                                                |
| Errors     | Finance gets 404 for any document not forwarded to FINANCE, the same answer as a missing document. Admin keeps 403. Seller and manager keep the current rule. |

## Acceptance criteria

- [ ] Given a document forwarded to FINANCE, when finance clicks "Abrir PDF" in
      Documentos recebidos, then the PDF opens (backend: `GET /documents/:id`
      and `/file` answer 200; screen pending #21).
- [ ] Given a document forwarded to the manager, when finance calls
      `GET /documents/:id/file`, then it receives 404.
- [ ] Given a document that was not forwarded, when finance calls
      `GET /documents/:id` or `/file`, then it receives 404.
- [ ] Given a seller, then they still have no access to Documentos recebidos.
- [ ] Given 390 px and keyboard, then the button works and the PDF opens without
      horizontal page scroll (web part).

## Technical constraints

- One access rule in the documents module, not duplicated.
- Tests with the three cases (FINANCE, MANAGER, not forwarded).
- v2 components and the #20 viewer, no new library (web part).

## Context and references

- PRD: US-024, RN-19.
- The first text of F24 said finance reads `GET /documents/:id` and the PDF of
  documents forwarded to FINANCE; the sentence was lost when API and screen
  joined in #41. PM decision of 2026-12-10: a 1-point continuation.
- Depends on #41 (done). Web part depends on web PR #21.

## Pending decisions

None.
