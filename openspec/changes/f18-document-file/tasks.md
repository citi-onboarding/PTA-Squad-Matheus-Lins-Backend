## 1. SDD

- [x] 1.1 Write the task, proposal, document-triage delta spec, design, and tasks for the file download (F18, US-018, RN-08, RN-10)
- [x] 1.2 Run `pnpm exec openspec validate f18-document-file --strict`

## 2. Red

- [x] 2.1 Developer writes HTTP tests with in-memory repositories for every scenario: the uploader gets the same bytes with `application/pdf`, inline disposition, and `private, no-store`; the manager gets a seller's file; another seller and an unknown id get the same 404; finance and administrators get 403; no session gets 401; an invalid id gets 400; PROCESSING and FAILED documents still return the file; an accented file name is encoded with `filename*` and an ASCII fallback; the listing and the detail still never return the content
- [x] 2.2 Developer writes a unit test for the `Content-Disposition` builder (plain, accented, quotes and backslashes, control characters)
- [x] 2.3 Developer writes an integration test on Testcontainers Postgres: `findFile` returns the stored bytes, the file name, and the uploader, and `null` for an unknown id
- [x] 2.4 Add stubs with the final signatures (repository method, service method, header builder, route) that reject with "Not implemented", so tests fail on assertions
- [x] 2.5 Run the new unit and HTTP tests and the integration test with Docker, and confirm they fail on assertions
- [x] 2.6 Checkpoint with the user on the Red tests before Green

## 3. Green

- [x] 3.1 Implement `findFile` in the repository and its in-memory test double
- [x] 3.2 Implement `DocumentService.file` with the shared visibility rule
- [x] 3.3 Implement the header builder and `GET /documents/:id/file`, register it in OpenAPI, and regenerate `openapi.json`
- [x] 3.4 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [ ] 4.1 Remove duplication and clarify names without changing behavior
- [ ] 4.2 Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` and confirm the suite stays green

## 5. Consolidation

- [ ] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, and `pnpm test:integration`, and check that `openapi.json` matches the schemas
- [ ] 5.2 Write `docs/changes/f18-document-file.md` from the template, evaluate the ADR, and update the index
- [ ] 5.3 Review the change with `citi-review-change`, then open the pull request
