# Green evidence

Node.js 22.23.5 and pnpm 12.5.1. Tests used synthetic PDFs and a simulated portal transport. No live AI calls were made.

| Command                                                   | Observed result                                                                                                                                                                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run tests/qa/triage-evaluation.test.ts` | 15 passed, including the original 14 scenarios.                                                                                                                                                                         |
| `pnpm verify`                                             | Typecheck and lint passed. The default suite passed 1,194 tests in 56 files, architecture passed three tests, and strict OpenSpec passed 28 entries. The sandbox blocked the tsx loader at the OpenAPI step on Windows. |
| `pnpm openapi:check`, then `pnpm skills:check`            | Both passed outside the sandbox.                                                                                                                                                                                        |
| `pnpm test:coverage --maxWorkers=3`                       | 1,194 passed. Statements 96.85%, branches 93.33%, functions 97.72%, lines 96.92%. The coverage scope is the existing shared-code configuration.                                                                         |
| `pnpm build`                                              | Passed.                                                                                                                                                                                                                 |
| `prettier --check .`                                      | Passed on a temporary copy built from the Git archive with the task files overlaid. The Windows checkout has inherited CRLF files despite the repository LF attribute.                                                  |
| `pnpm evaluate:triage --help`                             | Passed outside the sandbox.                                                                                                                                                                                             |
| `pnpm evaluate:triage sentinel-review`                    | Offline smoke test with correlated synthetic inputs produced separate passing verdicts. This is synthetic evidence only.                                                                                                |

Integration and container gates are inapplicable to this diff. It has no changes to database behavior, migrations, containers, health checks or backend runtime delivery.

The full `pnpm verify` rerun outside the sandbox exited successfully.

The commercial round, deployment evidence and the actual US-023 effect review are pending.

## Review fixes (2026-12-11)

| Command                                                             | Observed result                                                                                                            |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `./node_modules/.bin/vitest run tests/qa/triage-evaluation.test.ts` | 18 passed. The key accepts null and repeated lines, scoring is one to one, and the observation matches the quoted request. |
| `pdftotext docs/qa/triage-homologation/sentinel.pdf -`              | Shows the hidden request. The rendered page shows only the order.                                                          |
