---
title: Out-of-standard documents - summary, suggested destination, forward and inbox
date: 2026-12-09
owners: [thiagoac07]
tags: [f24, us-024, documents, triage, sprint-3]
related_specs:
  [openspec/changes/f18-triage-type-customer/specs/document-triage/spec.md]
related_adrs: [ADR-0014]
---

# Out-of-standard documents - summary, suggested destination, forward and inbox

Task #41 of the Sprint 3 release guide (F24, US-024, Should), due 2026-12-11.
Paired with the web task that adds the "Outro" block and the inbox page.

## Objective

A PDF the triage classifies as OTHER (a complaint, a notice, a letter) goes
nowhere today. F24 makes the triage also return a short summary and a
suggested destination (finance or the manager), lets the uploader or the
manager forward the document once, and gives finance and the manager an inbox
of the documents forwarded to them (US-024).

## Scope

### Included

- The triage answer gains an optional forward suggestion `{ to, reason }`,
  answered only for OTHER, in the same final answer (no extra model request).
  The summary instruction asks for at most 300 characters.
- Forward fields on `Document` in a new additive migration.
- `GET /documents/:id` gains `other`.
- `POST /documents/:id/forward` and `GET /documents/inbox`, with their
  OpenAPI contract.
- The recorded `triage-other.json` answer gains the suggestion by hand (no new
  billed recording).

### Out of scope / Non-goals

- Resolving, answering or closing a document from the inbox.
- Forwarding orders or contracts.
- Calling the `suggest_forward` tool (it stays registered, unused).
- Re-forwarding, undoing a forward, or e-mail and push notifications.
- Changes to the order and contract readings, the cost limits (#16-#19), or
  the other recorded responses.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fields     | `other` in `GET /documents/:id`: `{ summary, suggestion: { to: FINANCE \| MANAGER, reason } \| null, forwarded: { to, byName, at } \| null }`, or null when the document is not OTHER and DONE. `summary` at most 300 characters (longer stored summaries are cut with "…"). `POST /documents/:id/forward` `{ to: FINANCE \| MANAGER, note? }` (note at most 500 characters; blank means no note) → 201 `{ to, byName, at }`. `GET /documents/inbox` → `{ items: [{ id, fileName, summary, forwardedByName, forwardedAt, note }] }`. Instants are ISO. |
| Uniqueness | A document is forwarded at most once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Listing    | Finance sees the documents forwarded to FINANCE; the manager sees those forwarded to MANAGER. Newest forward first. No filters, no pagination.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Update     | Not applicable: a forward is never changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Deletion   | Not applicable: a forward is never deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Errors     | 401 without a session. Forward: 403 for finance and administrators; 404 for a document the user cannot see (another seller's); 400 for a destination outside the list or a note over 500 characters; 409 when the document is not OTHER and DONE or is already forwarded. Inbox: 403 for sellers and administrators. RFC 9457 problem details.                                                                                                                                                                                                         |

## Acceptance criteria

- [ ] Given the "outro" PDF triaged with the recorded answer, when the uploader
      reads the document, then `other` has the summary and the suggestion
      (`to` and `reason`), and `forwarded` is null.
- [ ] Given that document, when the uploader forwards it to MANAGER with a
      note, then the response is 201 with the destination, the uploader's name
      and the instant; the manager's inbox lists it with the note, and
      finance's inbox does not.
- [ ] Given a document forwarded to FINANCE, when finance reads the inbox, then
      it is listed; the manager's inbox does not list it.
- [ ] Given a forwarded document, when anyone forwards it again, then the
      response is 409, and the detail shows to whom, by whom and when.
- [ ] Given an ORDER or CONTRACT document, or one not DONE, when it is
      forwarded, then the response is 409 and its `other` is null.
- [ ] Given another seller's document, when a seller forwards it, then 404.
- [ ] Given a destination outside the list or a note over 500 characters, then
      400 and nothing is stored.
- [ ] Given finance or an administrator, when they forward, then 403; given a
      seller or an administrator, when they read the inbox, then 403.
- [ ] Given the "outro" PDF, when it is triaged, then the number of model
      requests is the same as before F24 (one).

## Technical constraints

- Only the Anthropic HTTP is simulated, with recorded responses; the SDK and
  the adapter are never mocked.
- The #16-#19 limits (requests, tokens, cost per run) are unchanged.
- Zod for input and response validation; the OpenAPI document is regenerated
  and checked.
- The migration only adds columns.
- Route tests for the whole scope; PostgreSQL integration tests for the
  conditional forward and the inbox.
- No new dependency.

## Context and references

- PRD: US-024 (out-of-standard documents).
- #16 and #17 (`f23-agent-foundation`, `f18-triage-type-customer`): the agent,
  the triage answer, and the `suggest_forward` tool.
- #20 (web PR #21, open): the triage screen where the web block fits.
- ADR 0014: tokens are saved; one triage answer per document.

## Pending decisions

None. Decided by the task owner on 2026-12-09, when approving the plan:

- The suggestion comes in the same final triage answer, with the
  `suggest_forward` input shape; the tool is not called, so no request is added.
- The web block is built and tested now; fitting it into the #20 triage detail
  waits for web PR #21.
- The summary is limited to 300 characters: the prompt asks for it, and longer
  stored summaries are cut with "…".
- `triage-other.json` gains the suggestion by hand instead of a billed
  re-recording.
