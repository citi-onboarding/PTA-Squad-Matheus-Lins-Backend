# Green evidence - f24-document-forward

Date: 2026-12-09. Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`. Docker Desktop running.

## Production changes

- `prisma/schema.prisma` and migration `20261209130000_document_forward`: enum
  `ForwardDestination`, four nullable `Document` columns, index on
  (`forwardedTo`, `forwardedAt`), FK to `User` (set null). Additive only;
  generated client regenerated with `pnpm db:generate`.
- `documents.agent.ts`: `forwardSuggestionSchema` and the optional `forward`
  field in the triage answer; the prompt asks for it only for readable OTHER
  documents and limits the summary to 300 characters.
- `documents.repository.ts`: `forwarded` in the detail, the conditional
  `forward` and `listInbox`.
- `documents.view.ts`: the `other` block and the 300-character cut.
- `documents.service.ts`: `forward` (404, then 409) and `inbox`.
- `documents.schemas.ts`, `documents.routes.ts`: the body, the responses, the
  two OpenAPI paths; `GET /inbox` before `/:id` for FINANCE and MANAGER; the
  SELLER/MANAGER check moved to each existing route.
- `openapi.json` regenerated with `pnpm openapi:generate`.

## Same tests

```text
$ pnpm exec vitest run src/app/documents.test.ts -t "F24"
      Tests  20 passed | 59 skipped (79)

$ pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
      Tests  20 passed (20)

$ pnpm exec vitest run src/app/documents.test.ts src/modules/documents
 Test Files  7 passed (7)
      Tests  195 passed (195)

$ pnpm exec vitest run
 Test Files  55 passed (55)
      Tests  1199 passed (1199)
```

## Contract and static checks

```text
$ pnpm exec tsc --noEmit -p tsconfig.json
(no output)

$ pnpm openapi:check
$ node --import tsx scripts/check-openapi.ts
(no difference)

$ pnpm exec eslint src/modules/documents src/app/documents.test.ts
(no output)
```

The first lint run flagged `prefer-nullish-coalescing` on the note transform
(`note ? note : null`); it became `note?.length ? note : null`, which keeps a
blank note as null, and the F24 tests passed again (20 passed).
