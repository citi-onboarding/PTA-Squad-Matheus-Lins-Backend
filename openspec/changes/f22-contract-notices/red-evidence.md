# F22 contract notices — Red evidence

Run on 2026-12-09 (Windows, Node 26 with
`NODE_OPTIONS=--no-experimental-webstorage`).

## Route tests

```text
pnpm exec vitest run src/app/contract-notices.test.ts
```

Result: `Tests 25 failed (25)`. There is no route at `/contract-notices`, so
every request reaches the application's 404:

- `expected 200 "OK", got 404 "Not Found"`: the queue, 20 days, the 31/30/0
  borders, overdue, on time and expired excluded, order, and the changed
  deadline;
- `expected 201 "Created", got 404 "Not Found"`: handling with and without a
  note;
- `expected 409 "Conflict"`, `expected 400 "Bad Request"` and
  `expected 401 "Unauthorized"`: all `got 404 "Not Found"`;
- `expected 404 to be 403`: the seller, finance and admin cases.

In the first run the "unknown contract" case passed by accident, because the
missing route also answers 404. The test now also checks the detail "The
contract was not found.", and fails with
`expected 'Route POST /contract-notices/999/hand…' to be 'The contract was not found.'`.

The test imports the repository types from
`src/modules/contracts/contract-notices.repository.ts`, which does not exist
yet. Vitest erases type-only imports, so the run reaches the assertions;
`pnpm typecheck` fails until Green creates the module.

## PostgreSQL integration

`src/app/contract-notices.integration.test.ts` covers:

- the queue from the database;
- the stored row with a null blank note;
- two racing handlings that keep one;
- a changed stored deadline that brings the notice back;
- the 409 and 404 cases;
- the seller refusal.

Run after Docker Desktop was opened (Docker 29.9.2, Testcontainers PostgreSQL
17):

```text
pnpm exec vitest run --config vitest.integration.config.ts src/app/contract-notices.integration.test.ts
```

Result: `Tests 6 failed (6)`. The migrations apply, the fixture stores the
contracts, and then:

- `expected 200 "OK", got 404 "Not Found"`: the queue and the changed
  deadline;
- `expected 201 "Created", got 404 "Not Found"`: the stored handling;
- `expected [ 404, 404 ] to deeply equal [ 201, 409 ]`: the race;
- `expected 409 "Conflict", got 404 "Not Found"`: on time and expired;
- `TypeError: Cannot read properties of undefined (reading 'count')`: the
  seller case. The Prisma client has no `contractNoticeHandling` model yet.

## Review corrections (task 7.2)

```text
pnpm exec vitest run src/app/contract-notices.test.ts -t "body is an object"
```

Result: `2 failed`.

- "answers 400 to a JSON null body and stores nothing":
  `expected 400 "Bad Request", got 500 "Internal Server Error"`. The review
  expected `express.json` to refuse `null`, but the route receives it and
  fails: a real defect, not only a contract mismatch.
- "publishes the body as an object, never as null":
  `expected { type: [ 'object', 'null' ], … } to match object { type: 'object' }`.
