# Red evidence - f24-document-forward

Date: 2026-12-09. Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`. Docker Desktop running.

## Recorded response

`tests/fixtures/anthropic/triage-other.json`: the answer text gained
`"forward": { "to": "MANAGER", "reason": "..." }` by hand, and the
description says so. No billed re-recording (task owner, 2026-12-09). Usage,
ids and the thinking signature are unchanged.

## Route tests

```text
$ pnpm exec vitest run src/app/documents.test.ts -t "F24"
     × shows the summary and the suggestion, with one model request
     × cuts a stored summary over 300 characters with an ellipsis
     × has no suggestion when the run stored none
     × is null for an ORDER document
     × forwards to the manager with a note and shows who and when
     × lets the manager forward a seller's document
     × answers 409 to a second forward and keeps the first
     × answers 409 to an ORDER document and to one not yet DONE
     × answers 404 to a seller forwarding another seller's document, the same as an unknown id
     × answers 400 to a destination outside the list and stores nothing
     × answers 400 to no destination and stores nothing
     × answers 400 to a note over 500 characters and stores nothing
     × lists a document forwarded to the manager only in the manager's inbox
     × lists a document forwarded to finance only in finance's inbox, a blank note as null
     × lists the most recent forward first
     × answers 403 to seller
      Tests  16 failed | 4 passed | 59 skipped (79)
```

Failure reasons: `other` is absent from the detail (`expected undefined`),
and the forward and inbox routes do not exist (404 instead of 201/409/400;
`/documents/inbox` is read as an invalid id).

The 4 passing tests guard behavior that already holds: 401 without a session,
and 403 for finance and administrators on the forward and for administrators
on the inbox, all from the existing authentication and role checks.

Whole file: `pnpm exec vitest run src/app/documents.test.ts` → `16 failed | 63
passed (79)`. The 59 earlier tests still pass with the edited recording.

## Integration tests

```text
$ pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts -t "F24"
     × records the forward once, with who, when and the note
     × lets only one of two simultaneous forwards win
     × refuses to forward an ORDER document
     × lists one destination's documents, newest forward first, with the latest run's result
TypeError: repository.forward is not a function
      Tests  4 failed | 16 skipped (20)
```

## Typecheck

`pnpm exec tsc --noEmit` fails only on the missing contract the tests name:
`DocumentForward` and `ForwardDestination` are not exported, and
`forward`, `listInbox` and `DocumentDetail.forwarded` do not exist.
