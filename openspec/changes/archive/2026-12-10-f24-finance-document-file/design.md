## Context

`DocumentService` decides visibility with one predicate, `canSee`, used by the
detail (`visible`) and the file (`file`): the manager sees every document, a
seller sees what they uploaded. The detail already carries the forward
(`forward.to`); the file lookup returns only `uploadedByUserId`. Both routes
sit behind `requireRole("SELLER", "MANAGER")`, as do every triage action.

## Goals / Non-Goals

**Goals:** finance reads the detail and the PDF of documents forwarded to it,
with the rule in one place.

**Non-Goals:** finance acting on a document; the web screen (waits for #21).

## Decisions

### D1. `canSee` takes the forward destination

`canSee(user, { uploadedByUserId, forwardedTo })` adds
`user.role === "FINANCE" && forwardedTo === "FINANCE"`. The file lookup returns
`forwardedTo` too, so detail and file share the same predicate. Rejected: a
separate finance check in each route (duplicated rule, against the task).

### D2. Only the two read routes accept FINANCE

`GET /documents/:id` and `GET /documents/:id/file` use
`requireRole("SELLER", "MANAGER", "FINANCE")`; every action keeps
`requireRole("SELLER", "MANAGER")`, so finance can read but never act, even
though `visible` (used by actions) would let it through.

### D3. 404 hides what finance may not see

A document not forwarded to FINANCE answers 404 like a missing one, as the
seller already gets for another seller's document.

## Risks / Trade-offs

- [A future action route opened to FINANCE] → would inherit `visible`; the
  route-level role list stays the guard, noted in the code.
