## Context

See proposal.md - Why. The triage agent (#16, #17) ends every run with one
structured answer; a `tool_use` stop costs another model request. The
`suggest_forward` tool exists but only records `{ recorded: true }`. The
documents router allows SELLER and MANAGER on every route; the visibility rule
(RN-08) is "a seller sees what they uploaded, the manager sees everything".

## Goals / Non-Goals

**Goals:** a suggestion with no extra request; a single, race-safe forward; an
inbox per role.

**Non-Goals:** changing the order and contract readings, the limits, or the
other recorded responses.

## Decisions

### D1. The suggestion is part of the final triage answer

The answer schema gains an optional `forward: { to, reason }`, the same shape
as the `suggest_forward` input, and the prompt asks for it only when the type
is OTHER. It is stored in the run result with the rest of the answer.

- Rejected: calling `suggest_forward`. It adds a request per OTHER document,
  which the acceptance criterion forbids (task owner, 2026-12-09).
- Optional instead of nullable-required: the existing recorded answers stay
  valid unchanged, and only `triage-other.json` gains the field.

### D2. The 300-character summary is enforced when reading

The prompt asks for at most 300 characters, but the answer schema keeps its
500 limit: tightening it would make a slightly long answer fail and retry,
adding requests. The detail and the inbox cut the stored summary to 300
characters with "…", which also covers runs stored before F24.

### D3. Forward columns on `Document`

`forwardedTo` (enum `ForwardDestination`: FINANCE, MANAGER), `forwardedByUserId`
(FK to `User`, set null on delete like the other `Document` users), `forwardedAt`, `forwardNote`, all nullable, plus an
index on (`forwardedTo`, `forwardedAt`). One forward per document makes a
separate table unnecessary.

The write is conditional (`forwardedAt IS NULL`, status DONE, type OTHER), so a
racing second forward updates nothing and answers 409.

### D4. Per-route roles in the documents router

The router keeps `requireAuth` for all routes and moves the SELLER/MANAGER
check to each existing route. `GET /inbox` is declared before `/:id` with
FINANCE/MANAGER. Existing routes keep their behavior.

### D5. The inbox reads the summary from the latest run

The summary is not copied into the new columns: the inbox selects the latest
finished run's result per forwarded document, as the detail does.

## Risks / Trade-offs

- [The model omits the suggestion for an OTHER document] → `suggestion` is
  null and the web lets the person choose; the forward still works.
- [The hand-edited `triage-other.json` no longer matches a real response
  byte for byte] → only the answer text gains the field; the change summary
  records it, and a later re-recording can replace it.

## Migration Plan

Additive migration; rollback is dropping the columns, the index and the enum.
