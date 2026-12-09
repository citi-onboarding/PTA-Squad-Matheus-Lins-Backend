---
change_id: f18-document-file
date: 2026-12-08
status: in-progress
owners: [FlavioNorberto]
tags: [F18, US-018, RN-08, RN-10, documents]
related_adrs: []
openspec_change: openspec/changes/f18-document-file/
---

# Triage: download the stored PDF

## Objective

The portal's triage screen (web card #20) shows the PDF next to what the agent
read, so a person checks the result against the original before confirming it
(US-018 to US-020, RN-10). The API stored the PDF but never returned it; this
change adds a read-only route that returns it to the people allowed to see the
document.

## Change made

- `GET /documents/:id/file` in the documents router, behind the router's
  existing session and SELLER/MANAGER role checks.
- `DocumentRepository.findFile(id)` reads only the file name, the content, and
  the uploader. It is the only read that loads the content for a person;
  `findById` and `list` still leave it out.
- `DocumentService.file(user, id)` applies the detail's visibility rule. The rule
  now lives in one `canSee(user, uploadedByUserId)` function used by both the
  detail and the file, so they cannot drift apart.
- `inlineDisposition(fileName)` builds `Content-Disposition: inline` with a
  quoted ASCII fallback (every character outside printable ASCII, the quote,
  and the backslash become `_`) and an RFC 5987 `filename*` (UTF-8,
  percent-encoded, including `'`, `(`, `)`, and `*`). A file name can never
  break or inject a header.
- The route answers with `Content-Type: application/pdf`, `Content-Length`,
  that disposition, and `Cache-Control: private, no-store`; `helmet` keeps adding
  `X-Content-Type-Options: nosniff`.
- The route is registered in OpenAPI from the same schemas, and `openapi.json`
  is regenerated.

## Resulting behavior

- The seller who uploaded a document receives its PDF exactly as uploaded, inline,
  with its file name.
- The manager receives the PDF of any document.
- A seller asking for another seller's document receives 404, the same problem as
  for an unknown id, so the document's existence is not revealed (RN-08).
- Finance and administrators receive 403; a request without a valid session
  receives 401; an invalid id receives 400.
- The file is returned in every status: RECEIVED, PROCESSING, DONE, UNREADABLE,
  and FAILED.
- A file name with accents, such as `Pedido reposição.pdf`, is sent as
  `filename="Pedido reposi__o.pdf"; filename*=UTF-8''Pedido%20reposi%C3%A7%C3%A3o.pdf`.
- The listing and the detail still never return the PDF.

## Impact

- **API:** additive. One new route; no existing answer changes.
- **Web:** the portal's change `f18-document-triage` reads this route to show the
  PDF in the triage review. Until this is deployed, the portal shows "Não foi
  possível carregar o PDF." and keeps the result usable.
- **Database:** no migration; the content column already existed (F23).
- **Security:** the same visibility rule as the detail, shared in code; no public
  or signed URL; no caching by shared caches; neither the content nor the file
  name is logged.
- **Performance:** a file of at most 10 MB is read only when this route is
  called; the detail polling of the portal does not load it.
- **Risk:** low. No change to the agent, the triage, or authorization rules.

## Validations executed

- Red (commit `e66631c`):
  - `pnpm exec vitest run src/modules/documents/content-disposition.test.ts`:
    `Tests 5 failed (5)`, each `AssertionError: expected '' to be 'inline;
filename="…'`.
  - `pnpm exec vitest run src/app/documents.test.ts`:
    `Tests 6 failed | 53 passed (59)`; the six file scenarios (uploader bytes and
    headers, manager, foreign and unknown 404, invalid id 400, PROCESSING and
    FAILED, accented name) expected 200, 404, or 400 and got
    `500 "Internal Server Error"` from the stub.
  - `pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts`:
    `Tests 2 failed | 14 passed (16)` on the stub's `Error: Not implemented`.
  - The 403 (finance, administrator) and 401 tests passed at once, because the
    router already requires a session and the role on every route. A temporary
    mutation to `router.use(requireAuth)` made both 403 tests fail
    (`Tests 8 failed | 1 passed | 50 skipped`), and the file was restored.
- Green (commit `0890f07`):
  - `pnpm exec vitest run src/modules/documents/content-disposition.test.ts src/app/documents.test.ts`:
    `Test Files 2 passed (2)`, `Tests 64 passed (64)`.
  - The integration file above: `Tests 16 passed (16)`.
  - `pnpm test`: `Test Files 49 passed (49)`, `Tests 983 passed (983)`.
- Refactor (commit `15cabcb`, test-only): `pnpm typecheck` and `pnpm lint` clean;
  `pnpm test`: `Tests 983 passed (983)`;
  `pnpm exec vitest run src/app/documents.test.ts -t "404"`:
  `Tests 3 passed | 56 skipped (59)`.
- Consolidation:
  - `pnpm format:check`: `All matched files use Prettier code style!`
  - `pnpm verify`: `Test Files 49 passed (49)`, `Tests 983 passed (983)`;
    architecture `Tests 3 passed (3)`; `openspec validate --all --strict`
    `Totals: 23 passed, 0 failed (23 items)`; `openapi:check` and
    `skills:check` clean.
  - `pnpm exec openspec validate f18-document-file --strict`:
    `Change 'f18-document-file' is valid`.
  - `pnpm test:coverage`: `Tests 983 passed (983)`, all files 96.8 % statements,
    92.16 % branches, 97.7 % functions, 96.87 % lines (measured on
    `src/shared/**` by the existing configuration).
  - `pnpm build`: `tsc --noEmit` and `tsc -p tsconfig.build.json` with no errors.
  - `pnpm test:integration`: `Test Files 1 failed | 18 passed (19)`,
    `Tests 8 failed | 255 passed (263)`. All eight failures are in
    `src/shared/erp/erp-client.integration.test.ts` ("ERP client against the
    real ERP", `ErpRequestError: ERP request failed (http)`), which runs only
    with the local `ERP_API_KEY` and is skipped in CI. They are unrelated to
    this change: with the change stashed, the same file gave
    `Tests 8 failed | 3 passed (11)`.

## Related artifacts

- Task: [`docs/tasks/document-file.md`](../tasks/document-file.md)
- Proposal: [`proposal.md`](../../openspec/changes/f18-document-file/proposal.md)
- Specification: [`specs/document-triage/spec.md`](../../openspec/changes/f18-document-file/specs/document-triage/spec.md)
- Design: [`design.md`](../../openspec/changes/f18-document-file/design.md)
- Tasks: [`tasks.md`](../../openspec/changes/f18-document-file/tasks.md)
- ADR: Not applicable. The change adds one read-only route inside the documents
  module that reuses the detail's existing visibility rule (RN-08, ADR 0015). It
  changes no durable boundary or data contract (the API change is additive and
  no stored data changes), adds no dependency or provider, and sets no new
  security or compatibility invariant: the file follows the rule the detail
  already had.

## Usage

`GET /documents/{id}/file` with `Authorization: Bearer <session token>`. The
portal fetches it as a Blob and shows it with the browser's PDF viewer; a browser
can also open it directly while the session header is sent.

## Implementation notes

- The ASCII fallback is lossy on purpose (`ç` becomes `_`); browsers that read
  `filename*` show the original name.
- The real-ERP integration suite fails locally while the ERP sandbox answers
  HTTP errors; that is outside this change and worth a separate check.
