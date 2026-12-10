---
change_id: f24-finance-document-file
date: 2026-12-10
status: shipped
owners: [thiagoac07]
tags: [f24, us-024, rn-08, rn-19, documents]
related_adrs: []
openspec_change: openspec/changes/archive/2026-12-10-f24-finance-document-file/
---

# Finance opens the PDF of documents forwarded to it

## Objective

Finance received forwarded documents in Documentos recebidos (#41) but could
only read their name, summary, and note. Task #44 (F24, US-024) lets finance
read the detail and the original PDF of a document forwarded to FINANCE, to
handle a charge without asking for the file.

## Change made

- `canSee` in `documents.service.ts`, the one visibility rule for the detail
  and the file, takes the forward destination: finance sees a document only
  when `forwardedTo` is `FINANCE`. Sellers and the manager keep their rule.
- `findFile` returns `forwardedTo` with the stored file.
- `GET /documents/:id` and `GET /documents/:id/file` accept FINANCE
  (`requireRole("SELLER", "MANAGER", "FINANCE")`); every triage action keeps
  `requireRole("SELLER", "MANAGER")`, so finance reads but never acts.
- The OpenAPI 403/404 descriptions of the two routes follow the new rule;
  `openapi.json` regenerated.

## Resulting behavior

- Finance reads the detail and the PDF of a document forwarded to FINANCE.
- A document forwarded to the manager, one never forwarded, and a missing one
  all answer finance 404.
- Admin gets 403; sellers and the manager keep their access; a seller still
  gets 403 on Documentos recebidos.

## Impact

- API: two existing routes accept one more role; shapes unchanged.
- Security: finance cannot tell an existing document it may not see from a
  missing one (RN-08, RN-19).
- Data, migrations, observability: none.
- Web: the "Abrir PDF" screen is the paired web change `f24-finance-document-pdf`
  (task 6.1), which reuses the triage PDF viewer of web PR #21 (merged into
  `develop`).

## Validations executed

- Red: `npx vitest run src/app/documents.test.ts -t "Task #44"` → 3 failed on
  status assertions ("expected 403 to be 200", "expected 404, got 403"), the
  admin guard passed; `npx vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts -t "stored file|stored bytes"`
  → 2 failed on the missing `forwardedTo`; typecheck and lint clean.
- Green and Refactor: `src/app/documents.test.ts` `Tests 83 passed (83)`;
  repository integration `Tests 21 passed (21)` three runs in a row. No
  structural refactor was needed.
- Existing tests changed with the specification: finance now gets 404 (not 403) on a detail or file not forwarded to it. A flaky #41 repository test was
  made independent of the concurrent-forward test, whose winner (MANAGER or
  FINANCE) is random.
- `pnpm format:check`: "All matched files use Prettier code style!".
- `pnpm verify`: `Test Files 57 passed (57)`, `Tests 1240 passed (1240)`;
  architecture `3 passed`; `spec:validate` `Totals: 33 passed, 0 failed (33
items)`; `openapi:check` and `skills:check` passed.
- `pnpm build`: passed.
- Document integration tests (documents module, order and contract from PDF):
  `Test Files 3 passed (3)`, `Tests 52 passed (52)`.
- `pnpm test:container`: not applicable (no migration or delivery change).
- Real API on a disposable database with two fictional documents (no AI
  call), as finance: `GET /documents/1` and `/file` (forwarded to FINANCE)
  200 `application/pdf`; `/documents/2` and `/file` (forwarded to the
  manager) 404; `/documents/99/file` 404. The web change opened the PDF in a
  real browser at 390 px by keyboard.
- `openspec validate f24-finance-document-file --strict`: valid.

## Related artifacts

- Task: [finance-document-file.md](../tasks/finance-document-file.md)
- Proposal: [proposal.md](../../openspec/changes/archive/2026-12-10-f24-finance-document-file/proposal.md)
- Spec: [document-forwarding](../../openspec/changes/archive/2026-12-10-f24-finance-document-file/specs/document-forwarding/spec.md)
- Design: [design.md](../../openspec/changes/archive/2026-12-10-f24-finance-document-file/design.md)
- Tasks: [tasks.md](../../openspec/changes/archive/2026-12-10-f24-finance-document-file/tasks.md)
- ADR: Not applicable. One more role on two read routes and one predicate
  widened; local, reversible, no new boundary or dependency.

## Usage

As finance, `GET /documents/:id` and `GET /documents/:id/file` for an item of
`GET /documents/inbox`.

## Implementation notes

- Archive after `f24-document-forward`, which introduces `document-forwarding`.
- The web part (task 6.1) is its own web change and PR into `develop`.
