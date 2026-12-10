---
change_id: f24-document-forward
date: 2026-12-09
status: shipped
owners: [thiagoac07]
tags: [f24, us-024, documents, triage, sprint-3]
related_adrs: []
openspec_change: openspec/changes/archive/2026-12-10-f24-document-forward/
---

# Out-of-standard documents: suggested destination, forward and inbox

## Objective

A PDF the triage classifies as OTHER reached nobody who should handle it. Task
#41 (F24, US-024) adds a suggested destination to the triage, a single forward
by the uploader or the manager, and an inbox for finance and the manager.

## Change made

- The triage answer gained an optional `forward: { to, reason }`, the same
  shape as the `suggest_forward` tool input (now one schema for both). The
  prompt asks for it only for readable OTHER documents, says not to call the
  tool, and limits the summary to 300 characters. No model request is added.
- Migration `20261209130000_document_forward`: enum `ForwardDestination` and
  four nullable `Document` columns (`forwardedTo`, `forwardedByUserId`,
  `forwardedAt`, `forwardNote`), an index on (`forwardedTo`, `forwardedAt`)
  and a set-null foreign key to `User`. Additive only.
- `GET /documents/:id` gained `other`; `POST /documents/:id/forward` and
  `GET /documents/inbox` were added with their OpenAPI contract.
- The forward is a conditional write (DONE, OTHER, not yet forwarded), so two
  simultaneous forwards have one winner.
- The documents router keeps authentication for every route and checks
  SELLER/MANAGER per route, so `GET /inbox` (declared before `/:id`) can admit
  FINANCE and MANAGER.
- The summary keeps its 500-character answer limit; the detail and the inbox
  cut it to 300 with "…" (design D2), which also covers older runs.
- `tests/fixtures/anthropic/triage-other.json`: the answer text gained the
  suggestion by hand (task owner, 2026-12-09); no billed re-recording.

## Resulting behavior

- A DONE OTHER document shows `other { summary, suggestion, forwarded }`; any
  other document shows `other: null`; a run without a suggestion shows
  `suggestion: null`.
- Triaging the "outro" PDF makes one model request, as before.
- The uploader or the manager forwards once: 201 `{ to, byName, at }`; a second
  forward, an ORDER or CONTRACT document, or a document not DONE answers 409;
  another seller's document 404; a bad destination or a note over 500
  characters 400; finance and administrators 403.
- Finance sees only what was forwarded to FINANCE, the manager only MANAGER,
  newest first; sellers and administrators get 403.

## Impact

- **API:** additive. One new field in the document detail and two new routes;
  existing routes keep their behavior and roles.
- **Database:** additive migration; existing rows keep null forward columns.
- **AI:** the triage prompt and answer schema changed; request count and cost
  limits (#16-#19) are unchanged.
- **Web:** the paired change adds the forward block and the inbox page.
- **Risk:** the model may omit the suggestion; the document can still be
  forwarded with a destination chosen by the person.

## Validations executed

All on 2026-12-09, Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`, Docker Desktop running.

| Gate                                                        | Result                                                                                                                                                |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                         | `All matched files use Prettier code style!`                                                                                                          |
| `pnpm verify`                                               | typecheck and lint clean; `Tests 1199 passed (1199)`; architecture `3 passed`; OpenSpec `Totals: 28 passed, 0 failed`; OpenAPI and skills checks pass |
| `pnpm build`                                                | exit 0                                                                                                                                                |
| `pnpm test:coverage`                                        | `Tests 1199 passed (1199)`; all files 96.85% statements, 93.33% branches, 97.72% functions, 96.92% lines                                              |
| `pnpm test:integration`                                     | `Test Files 23 passed \| 1 skipped (24)`; `Tests 377 passed \| 11 skipped (388)`                                                                      |
| `pnpm exec openspec validate f24-document-forward --strict` | `Change 'f24-document-forward' is valid`                                                                                                              |

Red, Green and Refactor evidence:
[red](../../openspec/changes/archive/2026-12-10-f24-document-forward/red-evidence.md),
[green](../../openspec/changes/archive/2026-12-10-f24-document-forward/green-evidence.md),
[refactor](../../openspec/changes/archive/2026-12-10-f24-document-forward/refactor-evidence.md).

Browser check against this API (port 3011, disposable database with fictional
data, no model request): the detail showed the summary and the MANAGER
suggestion; forwards answered 201, a second forward 409; each inbox listed only
its destination; the seller's inbox and finance's forward answered 403.

## Related artifacts

- Task: [docs/tasks/document-forward.md](../tasks/document-forward.md)
- Proposal: [proposal.md](../../openspec/changes/archive/2026-12-10-f24-document-forward/proposal.md)
- Specification: [document-forwarding](../../openspec/changes/archive/2026-12-10-f24-document-forward/specs/document-forwarding/spec.md)
- Design: [design.md](../../openspec/changes/archive/2026-12-10-f24-document-forward/design.md)
- Tasks: [tasks.md](../../openspec/changes/archive/2026-12-10-f24-document-forward/tasks.md)
- ADR: Not applicable. The change adds nullable columns, two routes and an
  optional answer field inside the documents module; putting the suggestion in
  the final answer applies ADR 0014's one-answer, token-saving rule rather than
  setting a new boundary, and every part is reversible with an additive
  migration. No trigger in `docs/adr/README.md` is reached.

## Usage

- Forward: `POST /documents/{id}/forward` with `{ "to": "MANAGER", "note": "..." }`
  and a seller (uploader) or manager session.
- Inbox: `GET /documents/inbox` with a finance or manager session.

## Implementation notes

- `triage-other.json` was edited by hand; a later re-recording can replace it.
- The web block is fitted into the triage detail after web PR #21 (#20).
