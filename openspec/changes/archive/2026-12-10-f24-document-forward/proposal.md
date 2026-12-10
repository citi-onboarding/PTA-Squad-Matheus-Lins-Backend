## Why

A PDF the triage classifies as OTHER (a complaint, a notice, a letter) goes
nowhere: nobody who should handle it is told. Task #41 (F24, US-024) makes the
triage also suggest a destination, lets the uploader or the manager forward
the document once, and gives finance and the manager an inbox of what was
forwarded to them. The web portal (paired change) shows the block and the
inbox page.

## What Changes

- The triage answer gains an optional forward suggestion `{ to, reason }`
  (`to` is FINANCE or MANAGER), answered only for OTHER, in the same final
  answer. No model request is added, and the #16-#19 limits are unchanged. The
  summary instruction asks for at most 300 characters.
- `GET /documents/:id` gains `other`: `{ summary, suggestion, forwarded }`, or
  null when the document is not OTHER and DONE.
- `POST /documents/:id/forward` with `{ to, note? }`:
  - answers 201 `{ to, byName, at }`;
  - only the uploader or the manager, only OTHER and DONE, only once;
  - 400 for a bad destination or a note over 500 characters, 403 for finance
    and administrators, 404 for a document out of reach, 409 when not OTHER
    and DONE or already forwarded.
- `GET /documents/inbox` → `{ items: [{ id, fileName, summary, forwardedByName, forwardedAt, note }] }`:
  finance sees FINANCE, the manager sees MANAGER, newest first; 403 for
  sellers and administrators.
- Not included:
  - resolving or answering a document from the inbox;
  - forwarding orders or contracts;
  - calling the `suggest_forward` tool;
  - re-forwarding, undoing a forward, e-mail or push.

## Capabilities

### New Capabilities

- `document-forwarding`: the forward suggestion of an out-of-standard
  document, its single forward, and the finance and manager inboxes.

### Modified Capabilities

None. `document-triage` (#16-#19) keeps its requirements: the suggestion is
an added, optional part of the answer, specified in `document-forwarding`.

## Impact

- **API:** two new routes and the `other` field in the document detail, added
  to the OpenAPI contract. Existing fields and routes are unchanged.
- **Database:** four nullable columns on `Document` (destination, user,
  instant, note) and an index for the inbox. The migration only adds.
- **AI:** the triage prompt and answer schema gain the optional suggestion;
  the request count and cost limits do not change. The recorded
  `triage-other.json` answer gains the suggestion by hand; no billed
  recording.
- **Security:** RN-08 visibility is reused (a seller reaches only what they
  uploaded); the inbox is scoped by role. The note is plain text, validated
  and never logged.
- **Observability:** no new logs. Errors are RFC 9457 problems.
- **Documentation:** `docs/tasks/document-forward.md` and the change summary.
  An ADR is evaluated at closing.
