## Why

F24 / US-024 (task #44, continuation of #41). Finance receives forwarded
documents in Documentos recebidos but only reads their name, summary, and note.
To handle a charge or a payment slip it needs the original PDF (amount, due
date, bank data) without asking whoever forwarded it. The first F24 text gave
finance read access to the detail and the PDF of documents forwarded to
FINANCE; the sentence was lost in #41. PM decision of 2026-12-10.

## What Changes

- `GET /documents/:id` and `GET /documents/:id/file` accept FINANCE, but only
  for a document forwarded to FINANCE.
- Any other document answers finance 404, the same as a missing document.
- Sellers and the manager keep their rule; admin keeps 403.

Out of scope: the manager's access; finance editing, confirming, or forwarding
again; the web "Abrir PDF" button, which waits for web PR #21 (PDF viewer).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-forwarding`: adds finance's read access to the documents forwarded
  to it (capability introduced by `f24-document-forward`; archive after it).

## Impact

- Business: finance handles forwarded charges with the original document.
- Security: finance reads only what was forwarded to it; other documents look
  missing (404), so their existence is not revealed (RN-08, RN-19).
- API: two existing routes accept one more role; response shapes unchanged;
  `openapi.json` regenerated if the documented 403/404 text changes.
- Data: none. Observability: none. Documentation:
  `docs/changes/f24-finance-document-file.md`.
