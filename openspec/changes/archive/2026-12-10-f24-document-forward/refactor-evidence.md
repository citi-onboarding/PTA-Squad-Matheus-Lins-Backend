# Refactor evidence - f24-document-forward

Date: 2026-12-09. Behavior unchanged; no test was edited.

## Changes

- `documents.agent.ts`: the `suggest_forward` tool input is now
  `forwardSuggestionSchema`, the same schema as the answer's `forward`, so
  the shape is defined once (design D1). The tool's JSON schema is the same.
- `documents.schemas.ts`: the 300-character limit of `other.summary` and of
  the inbox summary comes from `OTHER_SUMMARY_MAX` in `documents.view.ts`,
  the constant the cut uses.

Reviewed and kept: the separate `cannotForward` problem (its detail differs
from the order confirmation's), and the second read after the forward (the
session principal carries no name).

## Same tests and checks

```text
$ pnpm exec tsc --noEmit -p tsconfig.json
(no output)

$ pnpm exec eslint src/modules/documents
(no output)

$ pnpm openapi:check
$ node --import tsx scripts/check-openapi.ts
(no difference)

$ pnpm exec vitest run src/app/documents.test.ts src/modules/documents
      Tests  195 passed (195)

$ pnpm exec vitest run --config vitest.integration.config.ts src/modules/documents/documents.repository.integration.test.ts
      Tests  20 passed (20)
```
