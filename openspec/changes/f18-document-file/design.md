## Context

See proposal.md for the motivation. `Document.content` already stores the PDF
(F23). `DocumentRepository.findById` deliberately leaves the content out, and
`DocumentService.visible` holds the visibility rule (seller: own uploads;
manager: all; otherwise 404). The documents router already requires a session
and the SELLER or MANAGER role for every route, and `helmet` adds
`X-Content-Type-Options: nosniff`.

## Goals / Non-Goals

**Goals:**

- Return the file with exactly the detail's visibility rule, without loading
  the content on any other read.

**Non-Goals:**

- Streaming from external storage, range requests, or caching on the server.

## Decisions

### D1. A dedicated repository read for the file

Add `findFile(id)` returning `{ fileName, content, uploadedByUserId }` or
`null`. The existing `findById` keeps excluding the content, so the listing and
the detail never load up to 10 MB they do not use.

- Rejected: adding `content` to `findById`. Every detail read, including the
  portal's polling while a document is processed, would load the whole file.

### D2. The service applies the same visibility rule

`DocumentService.file(user, id)` answers 404 when the document is unknown or the
seller did not upload it, the same problem as `visible`, so both routes share
one rule and one message. The rule is expressed once and reused by `visible`
and `file`.

### D3. Response headers set by the route

The route sends the bytes with `Content-Type: application/pdf`,
`Content-Length`, `Content-Disposition: inline; filename="<ascii>";
filename*=UTF-8''<percent-encoded>` (RFC 6266 / RFC 5987), and
`Cache-Control: private, no-store`. The ASCII fallback replaces any character
outside printable ASCII, and the quote and backslash, with `_`. `inline` lets a
browser show the file; the portal reads it as a Blob either way.

- Rejected: `attachment`. It forces a download when the portal opens the file in
  a new tab.

### D4. OpenAPI from the schemas

The route is registered with the existing `documentParamsSchema` and the
`DocumentProblem` responses, and a binary `application/pdf` 200 answer;
`openapi.json` is regenerated, never edited by hand.

## Risks / Trade-offs

- [A 10 MB answer held in memory] → Bounded by the upload limit; one request per
  open detail in the portal, which caches it.
- [The file name is user input placed in a header] → Encoded per RFC 5987 with a
  sanitized ASCII fallback, so no header injection; it is never logged.
- [A new way to read documents] → It reuses the detail's visibility rule and is
  covered by the same authorization scenarios.

## Migration Plan

No migration. Deploy with the API; rollback is a revert. The portal degrades to
"Não foi possível carregar o PDF." while the route is missing.
