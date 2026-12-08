## Why

The portal's triage screen (web card #20) must show the PDF next to what the
agent read, so a person checks the result against the original before
confirming it (US-018 to US-020, RN-10). The API stores the PDF on upload but
never returns it, so the portal can only show the file in the moment of the
upload. Task: `docs/tasks/document-file.md`.

## What Changes

- New `GET /documents/:id/file`: the stored PDF exactly as uploaded, as
  `application/pdf`, inline, with its file name, and never cached by shared
  caches.
- The route has the same visibility as the document detail: a seller only their
  own uploads, the manager every document, finance and administrators refused.
- The file is available in every document status.
- OpenAPI and `openapi.json` gain the route.

Out of scope: any change to the listing or the detail (they still never return
the PDF), page images or text extraction, range requests, storage outside the
database, signed or public URLs, and any web change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-triage`: a person who can see a document can download its stored
  PDF. The capability is introduced by the open changes `f23-agent-foundation`
  and `f18-triage-type-customer`; this change adds one requirement to it.

## Impact

- **Business:** the triage review shows the original document beside the
  result, which is what makes the human check of RN-10 practical.
- **Security:** the same rule as the detail (RN-08): another seller's document
  answers 404, the same as an unknown id, so its existence is not revealed.
  The file is served only with a session, with `Cache-Control: private,
no-store`; the existing `nosniff` header applies. Neither the content nor the
  file name is logged.
- **API contract:** additive; one new route, no change to existing answers.
- **Database:** no migration; the content column already exists.
- **Observability:** the route is covered by the existing request logging,
  which logs no bodies.
- **Documentation:** `docs/tasks/document-file.md`,
  `docs/changes/f18-document-file.md`, the changes index, and `openapi.json`.
