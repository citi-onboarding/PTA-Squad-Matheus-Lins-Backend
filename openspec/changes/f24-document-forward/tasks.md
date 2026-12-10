## 1. SDD

- [x] 1.1 Fill in the task template (`docs/tasks/document-forward.md`).
- [x] 1.2 Write the proposal, delta spec, design and tasks.
- [x] 1.3 Validate the change in strict mode.
- [x] 1.4 Obtain explicit approval of the SDD and the Red plan.

## 2. Red

- [x] 2.1 Add the suggestion to the answer text of `triage-other.json` by hand.
- [x] 2.2 Write the route tests for the whole scope: the suggestion with one
      request, the `other` block and the 300-character cut, `other` null for
      ORDER, forward 201 with and without a note, 409 twice, not OTHER and not
      DONE, 404, 400, 403, 401, and the inbox per role and order.
- [x] 2.3 Write the PostgreSQL integration tests: the conditional forward under
      a second write and the inbox query.
- [x] 2.4 Run the narrowest tests and record [Red evidence](red-evidence.md).
- [x] 2.5 Obtain explicit Green approval.
- [ ] 2.6 PM checkpoint: Matheus Lins reviews the scenario tests.

## 3. Green

- [x] 3.1 Add the forward columns, enum, index and migration.
- [x] 3.2 Add the optional suggestion to the triage answer and prompt.
- [x] 3.3 Implement the repository, service, schemas and routes; regenerate
      the OpenAPI document.
- [x] 3.4 Rerun the same tests and record [Green evidence](green-evidence.md).
- [x] 3.5 Obtain explicit Refactor approval.

## 4. Refactor

- [x] 4.1 Review reuse and boundaries; rerun the tests and record
      [Refactor evidence](refactor-evidence.md).

## 5. Consolidation

- [x] 5.1 Run citi-verify-scope: `pnpm format:check`, `pnpm verify`,
      `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`.
- [x] 5.2 Run citi-close-change: `docs/changes/f24-document-forward.md`, the
      ADR decision, and the indexes.
- [x] 5.3 Run citi-review-change in a separate agent and resolve the findings.
- [ ] 5.4 Run citi-prepare-pr. Commit, push and open the PR only with explicit
      confirmation; watch CI until green.
- [ ] 5.5 After merge, obtain explicit archive confirmation and archive.

## 6. Acceptance matrix

| Criterion                                  | Route tests                               | Integration                   |
| ------------------------------------------ | ----------------------------------------- | ----------------------------- |
| AC1 Summary and suggestion                 | `other` with summary, suggestion, null    | Not applicable                |
| AC2 To the manager, not finance            | 201; manager's inbox lists, finance's not | Inbox query by destination    |
| AC3 Already forwarded shows who/when + 409 | `other.forwarded`; second forward 409     | Second conditional write = no |
| AC4 AI request count unchanged             | One recorded response consumed, DONE      | Not applicable                |
| Rules: not OTHER/DONE, 404, 400, 403, 401  | 409; 404; 400; 403; 401                   | Not applicable                |
