# Red results

- `pnpm exec vitest run src/modules/documents/order-proposal.test.ts` exited 1.
  All 13 new cases failed on the missing comparison or printed total fields.
  The 17 existing tests passed. See [unit output](red-unit.txt).
- `pnpm test:integration src/app/order-from-pdf.integration.test.ts` exited 1.
  The same proposal was read before and after a test catalog update, and both
  responses were missing the three new fields. The existing ERP total updated
  on both reads. The draft pricing regression and all 22 existing tests passed.
  The suite used disposable PostgreSQL and synthetic Anthropic responses. See
  [integration output](red-integration.txt).
- `pnpm typecheck` exited 0.
- The difference across unlike units [requires a contract decision](red-unit-comparison.md).
