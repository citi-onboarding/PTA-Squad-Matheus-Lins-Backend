# Red evidence - f12-history-load-raw-row

Date: 2026-12-09. Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`. Docker Desktop running.

Only the necessary tests: one integration block in
`src/app/history-load-report.integration.test.ts`, on the #32 sample load of
the three spreadsheets (real readers, service, PostgreSQL and route). The load
runs twice before the block. The sample already has the task's line
`894010;C9999;40480;3/3;100,00;02/01/2025;01/04/2025;;Em aberto`.

The #32 contract test "shows an issue with its row, its reason in Portuguese,
and the stored values" gained `rawRow: stored.rawRow` in its exact item.

```text
$ pnpm exec vitest run --config vitest.integration.config.ts src/app/history-load-report.integration.test.ts
     × returns the whole line of the pending receivable whose customer is not in the ERP
     × keeps the cells of every pending or discarded Clientes and Pedidos row, joined by ;
     × keeps no raw row for corrected issues
     × returns a null raw row for an issue stored without one
AssertionError: expected [ Array(1) ] to deeply equal [ ObjectContaining{…} ]   (no rawRow in the item)
AssertionError: Target cannot be null or undefined.                              (rawRow undefined)
AssertionError: expected undefined to be null                                    (no rawRow column)
AssertionError: expected [ { id: 74, …(7) } ] to deeply equal [ ObjectContaining{…} ]
      Tests  4 failed | 16 passed (20)
```

Passing already, as guards: "gives the same counts on a second run, with no
duplicated issue" (RN-16, existing behavior) and the #32 tests, including 403
for manager, seller and finance.
