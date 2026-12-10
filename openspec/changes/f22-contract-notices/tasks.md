## 1. SDD

- [x] 1.1 Fill in the task template (`docs/tasks/contract-notices.md`).
- [x] 1.2 Write the proposal, delta spec, design and tasks.
- [x] 1.3 Validate the change in strict mode.
- [x] 1.4 Obtain explicit approval of the SDD and the Red plan.

## 2. Red

- [x] 2.1 Write the unit and route tests for the whole scope: queue
      membership at 31, 30 and 0 days, overdue, on time and expired excluded,
      order, handling with and without a note, 409 twice and outside the
      queue, 404, 400, the changed deadline, and 401/403.
- [x] 2.2 Write the PostgreSQL integration tests for the repository: the
      handled deadlines, the unique key under a second handling, and the
      changed deadline.
- [x] 2.3 Run the narrowest tests and record commands and failures in
      [Red evidence](red-evidence.md).
- [x] 2.4 Review the Red evidence and obtain explicit Green approval.
- [ ] 2.5 PM checkpoint: Matheus Lins reviews the scenario tests.

## 3. Green

- [x] 3.1 Add the `ContractNoticeHandling` model and migration.
- [x] 3.2 Implement the repository methods, the service, the schemas and the
      router, and mount it in `createApp`. Regenerate the OpenAPI document.
- [x] 3.3 Rerun the same tests and record [Green evidence](green-evidence.md).
- [x] 3.4 Review the Green evidence and obtain explicit Refactor approval.

## 4. Refactor

- [x] 4.1 Review the reuse of the #21 rule and the module boundaries; rerun
      the tests and record [Refactor evidence](refactor-evidence.md).

## 5. Consolidation

- [x] 5.1 Run citi-verify-scope: `pnpm format:check`, `pnpm verify`,
      `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`.
- [x] 5.2 Run citi-close-change: `docs/changes/f22-contract-notices.md`, the
      ADR decision, and the indexes.
- [x] 5.3 Run citi-review-change in a separate agent and resolve the findings.
- [ ] 5.4 Run citi-prepare-pr. Commit, push and open the PR only with explicit
      confirmation; watch CI until green.
- [ ] 5.5 After merge, obtain explicit archive confirmation, archive the
      change, mark it shipped and update the indexes.

## 6. Acceptance matrix

| Criterion                                | Unit and route tests                              | Integration                        |
| ---------------------------------------- | ------------------------------------------------- | ---------------------------------- |
| AC1 Notice due in 20 days                | Queue lists it with `NOTICE_DUE` and its deadline | Listed from the database           |
| AC2 Borders 31, 30 and 0 days            | 31 absent; 30 and 0 listed                        | Not applicable                     |
| AC3 Overdue                              | Listed with `NOTICE_OVERDUE`                      | Not applicable                     |
| AC4 On time and expired out; empty queue | Both absent; empty items                          | Not applicable                     |
| AC5 Handle with or without a note        | 201 with name and instant; leaves the queue       | Row stored; blank note is null     |
| AC6 Handle twice                         | 409                                               | Unique key refuses a second row    |
| AC7 Outside the queue; unknown contract  | 409; 404                                          | Not applicable                     |
| AC8 Note over 500 characters             | 400, nothing stored                               | Not applicable                     |
| AC9 Changed deadline                     | Listed again                                      | Changed stored dates bring it back |
| AC10 Other roles                         | 403 with the detail; 401 without session          | Not applicable                     |

## 7. Review corrections (citi-review-change, 2026-12-09)

- [x] 7.1 Update the spec (body as an object, invalid id, two handlings at the
      same time, handled notice that becomes overdue) and design D2/D4.
- [x] 7.2 Red: the published body is an object and a JSON `null` body is 400.
- [x] 7.3 Green: the object schema, the absent body read in the route, and the
      regenerated `openapi.json`.
- [x] 7.4 Refactor, rerun the affected gates and update the evidence and the
      change document.
