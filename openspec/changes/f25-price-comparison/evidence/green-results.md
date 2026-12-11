# Green results

The approved contract adds the original printed unit to the comparison and
keeps the existing normalized price alert.

| Command                                                             | Red with approved contract                                   | Green                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------- |
| `pnpm exec vitest run src/modules/documents/order-proposal.test.ts` | [15 failed, 17 passed](red-unit-approved-contract.txt)       | [32 passed](green-unit.txt)        |
| `pnpm test:integration src/app/order-from-pdf.integration.test.ts`  | [1 failed, 23 passed](red-integration-approved-contract.txt) | [24 passed](green-integration.txt) |
| `pnpm exec vitest run src/app/documents.test.ts`                    | Not run                                                      | [83 passed](green-documents.txt)   |

The focused Red cases failed on missing comparison fields. The order PDF
integration suite used a disposable PostgreSQL container and synthetic
Anthropic responses. Supertest required permission to bind a local port for
the documents suite.

Typecheck, the generated OpenAPI check, strict validation of this OpenSpec
change, targeted Prettier, and `git diff --check` passed.
