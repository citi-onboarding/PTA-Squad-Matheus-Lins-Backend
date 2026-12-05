# F07 GREEN evidence

The GREEN checkpoint authorized the implementation of the agreed F07 behavior.
The original 37 RED tests were retained. The PostgreSQL suite adds tests for
the first boolean confirmation, stale review in another tab, configured replay
bounds, credit on replay, F05 draft coordination, and an acquisition that
returns to its original status while its competitor is still in preflight.

## Focused results

- The eight adapter tests initially failed because `getProduct` and
  `createOrder` were missing. After implementation, the adapter file passed
  all 40 tests with `pnpm exec vitest run src/shared/erp/erp-client.test.ts`.
- The six supplemental HTTP tests initially failed at the missing submit
  route. The first focused GREEN execution passed 43 tests with all five
  migrations applied. The final focused run passed **44 of 44**, including
  the competing-acquisition regression.
- The concurrent requests use distinct application instances and PostgreSQL
  pools. With both preflights held open, one request may acquire and make the
  only ERP create call. An independent client observes the committed key and
  the exact submitted bytes at the fake ERP boundary. The finalization-fault
  test uses a PostgreSQL trigger to fail the real write after simulated ERP
  acceptance.
- The replay controls count accepted orders independently of attempts. They
  verify original-receipt recovery after a lost response, exact byte and
  header reuse, retained identity after ambiguous 422 or local persistence
  failure, and key and payload removal only on an ordinary definitive refusal.
  No F07 test sent a request to the real ERP.

## Repository gates

All gates used pnpm 12.5.1. Integration and container gates ran with Docker
Engine and a disposable PostgreSQL instance.

| Command                     | Result                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `pnpm verify`               | 342 unit and 3 architecture tests passed. Typecheck, lint, strict OpenSpec, OpenAPI, and skills checks passed.           |
| `pnpm test:integration`     | 152 passed, 0 failed. 11 existing live-ERP tests skipped because the command unsets real ERP configuration.              |
| `pnpm test:coverage`        | 342 passed. Configured shared-code scope reached 97.56% statements, 97.08% branches, 98.33% functions, and 97.41% lines. |
| `pnpm build`                | Typecheck and the production TypeScript build passed.                                                                    |
| `pnpm test:container`       | Runtime and migration images built, all five migrations applied, and the production container smoke test passed.         |
| `pnpm exec prisma validate` | The Prisma schema passed validation.                                                                                     |

For the focused run, use `pnpm test:integration src/app/order-submission.integration.test.ts`
from the backend with ERP credentials and `F07_TEST_DATABASE_URL` unset.
The route tests configure a fake ERP replay window and mock only ERP HTTP.
The [design](design.md) records the limits of the real ERP evidence and the
configuration required for user-initiated replay.
