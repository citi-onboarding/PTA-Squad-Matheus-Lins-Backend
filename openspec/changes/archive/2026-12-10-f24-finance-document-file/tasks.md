## 1. SDD

- [x] 1.1 Fill in `docs/tasks/finance-document-file.md` with `citi-task-spec`
- [x] 1.2 Write the proposal, the `document-forwarding` delta spec, the design, and these tasks with `openspec-propose`
- [x] 1.3 Run `openspec validate f24-finance-document-file --strict`

## 2. Red (`citi-tdd-cycle`)

- [x] 2.1 Developer writes the route tests: finance reads detail and PDF of a document forwarded to FINANCE; 404 for one forwarded to the manager and for one not forwarded; 403 for admin; 403 inbox for a seller
- [x] 2.2 Developer writes the PostgreSQL repository test: the file lookup returns the forward destination
- [x] 2.3 Run the narrow tests and confirm they fail for the expected reasons; typecheck clean
- [x] 2.4 Checkpoint with the PM on the Red tests

## 3. Green

- [x] 3.1 `canSee` with the forward destination; the file lookup returns it; FINANCE on the two read routes
- [x] 3.2 Run the tests until they pass

## 4. Refactor

- [x] 4.1 Improve structure without changing behavior; rerun the tests

## 5. Consolidation

- [x] 5.1 Run the gates with `citi-verify-scope`
- [x] 5.2 Write `docs/changes/f24-finance-document-file.md` with `citi-close-change`, evaluate the ADR, update the index
- [x] 5.3 Review with `citi-review-change`
- [x] 5.4 Prepare the pull request into `develop` with `citi-prepare-pr`; commit, push, and open it after confirmation

## 6. Web part (paired web change)

- [x] 6.1 Web change `f24-finance-document-pdf`: "Abrir PDF" in Documentos recebidos with the triage viewer, in its own web PR into `develop` (web PR #21 merged first, with the manager's authorization of 2026-12-10)
