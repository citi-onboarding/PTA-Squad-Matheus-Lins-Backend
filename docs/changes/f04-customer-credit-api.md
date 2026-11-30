---
change_id: f04-customer-credit-api
date: 2026-11-30
status: in-progress
owners: [Eduardo Feliciano]
tags: [F04, US-004, RN-01, RN-08, RN-13]
related_adrs: [ADR-0008]
openspec_change: openspec/changes/f04-customer-credit-api/
---

# Consult customers and available credit

## Objective

Let sellers consult customers and available credit within their portfolios,
with all-portfolio access for managers and finance.

## Change made

The customer service reuses shared credit and portfolio rules. The Prisma
repository applies the portfolio constraint before scanning candidates and
reads matching unpaid titles in one batch. A repeatable read snapshot keeps
customer and receivable data consistent within a request.

PR #11 review found that customer logging discarded the portal request ID and
that app composition always constructed the Prisma customer repository. The
customer middleware now validates the incoming ID with Zod before logging.
`createApp` accepts a `CustomerRepository` override and defaults to Prisma.

## Resulting behavior

| Endpoint                | Contract                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /customers?q=`     | With bearer authentication, returns `{ items: [...] }`. Items contain `code`, `legalName`, `cnpj`, `city`, `state`, `sellerCode`, `status`, and `availableLimitCents`. Omitted `q` lists the authorized portfolio across all statuses. Search matches literal substrings of name or code regardless of accents and case, or CNPJ digits with optional punctuation. Results sort by legal name in pt-BR, then by code. |
| `GET /customers/{code}` | Looks up the exact ERP code. Returns the item fields plus `segment`, `registeredAt`, `creditLimitCents`, `openAmountCents`, `overdueAmountCents`, and `overdueReceivables`. Each overdue title includes `number`, `installment`, `amountCents`, `dueAt`, and `daysOverdue`. Dates are UTC ISO strings and titles sort by due instant, then number.                                                                    |

- Seller access requires an exact match to a nonblank seller code from the authenticated session. Managers and finance have global access.
- Money fields are integer BRL cents. Paid titles do not affect credit. Available credit can be negative.
- Problem Details uses 400 for blank or repeated search terms and blank detail codes, 401 for invalid sessions, 403 for denied access, 404 for an unknown detail code, and 500 for unexpected failures. Customer errors use a request identifier in place of the raw URL.
- Customer routes retain a valid `x-request-id` and generate a UUID when it is absent or invalid. The request log, response header, and Problem Details use that same ID. Logs use the route template and omit raw query values, customer data, and credentials.

## Impact

Two additive API routes and generated OpenAPI schemas are available to portal
clients. The change requires no schema migration, environment settings, or
dependencies. Customer and receivable reads do not modify business data.
Authentication retains the existing session activity update.

## Validations executed

The Red snapshot at `83e76b4` was reproduced separately in Docker Linux.
`pnpm test src/shared/customer-credit.test.ts src/shared/customer-portfolio.test.ts src/app/customers.test.ts`
reported 55 expected failures across three files. The missing domain rules
returned undefined, and missing routes failed status and contract assertions.

The approved Green implementation is in `0350308` and `c0fa2d1`.
Its targeted runs passed 19 domain, 36 customer HTTP, and 10 customer
PostgreSQL tests. The full Green run recorded p50 30.03 ms and p95 47.44 ms.
The final review found no behavior-preserving change worth committing.

| Final Linux command                                                                                      | Observed result                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                                      | All matched files use Prettier code style. Tracked checkout uses LF.                                                                                                                                                                         |
| `pnpm verify`                                                                                            | Typecheck and lint passed. 264 tests in 23 files passed, including 19 F04 domain and 36 F04 HTTP cases. Three architecture tests passed in the dedicated run. OpenAPI and skill checks passed.                                               |
| `pnpm test:coverage`                                                                                     | 264 tests passed. The configured coverage scope is `src/shared`.                                                                                                                                                                             |
| `pnpm test:integration`                                                                                  | 81 passed, including 10 F04 cases. The 11 real ERP tests were intentionally skipped in this environment. Query checks confirmed at most two business SELECTs, no title query for zero matches, and no writes to customer or receivable rows. |
| `pnpm test:container`                                                                                    | Production container smoke test passed after applying four existing migrations. The test used an ephemeral host port.                                                                                                                        |
| `pnpm build`                                                                                             | Typecheck and production TypeScript build passed.                                                                                                                                                                                            |
| `pnpm spec:validate` and `pnpm exec openspec validate f04-customer-credit-api --strict --no-interactive` | All nine repository items passed. F04 passed independently.                                                                                                                                                                                  |
| `pnpm openapi:check`                                                                                     | The generated file matches the executable schema registry.                                                                                                                                                                                   |

| Coverage scope           | Statements | Branches | Functions |  Lines |
| ------------------------ | ---------: | -------: | --------: | -----: |
| Global production source |     88.88% |   92.25% |    82.19% | 89.49% |
| `src/shared`             |     98.13% |   97.29% |    98.18% | 98.01% |
| `src/modules/customers`  |     97.64% |   97.05% |    96.15% | 98.71% |

Global and module metrics come from a supplemental V8 run covering production
TypeScript under `src/`, excluding tests, declarations, and generated Prisma
code. The configured CI thresholds apply to the shared scope.

Final authenticated search timing was **p50 21.61 ms** and **p95 29.68 ms**
against the 2,000 ms target. The PostgreSQL 17 fixture contained 120 customers
and 468 receivables. Supertest sent local HTTP requests under Node.js 22.23.2 in
Docker Linux test mode. Each of the three roles exercised no query, name, code,
and CNPJ. The run used 12 warmups and 120 measured calls, concurrency one, and
nearest-rank percentiles.

### Manual validation

Eduardo Feliciano reported the following checks on Fedora Linux using Docker,
PostgreSQL, Prisma Studio, and Thunder Client.

| Check                      | Reported result                                                                   |
| -------------------------- | --------------------------------------------------------------------------------- |
| Authentication             | Authenticated requests accessed the customer endpoints.                           |
| Customer list and detail   | Both endpoints returned customer data within the caller's access scope.           |
| Search                     | Searches found customers by name, code, and CNPJ.                                 |
| Normalization              | Name and code searches handled case and accents. CNPJ search handled punctuation. |
| Available credit           | The available limit matched the credit limit minus unpaid receivables.            |
| Seller portfolio           | Sellers saw only customers from their own portfolio.                              |
| Cross-portfolio detail     | A seller requesting another portfolio's customer received HTTP 403.               |
| Manager and finance access | Both roles could consult customers across portfolios.                             |

### PR #11 review validation

The review correction cycle ran on Fedora Linux 44 with Node.js 22.23.1,
Docker 29.10.1, and disposable PostgreSQL 17 databases. The live ERP suite
was disabled.

- Red and Green used `pnpm exec vitest run src/app/customers.test.ts -t 'customer review regressions'`.
  Red reported 2 failed and 2 passed. The valid UUID was replaced and the
  injected repository received zero calls. Green reported 4 passed.
- Refactor review kept the implementation as written. The UUID selection is
  scoped to customer routes, existing log sanitizers still apply, and the
  dependency override follows the other app repositories. The command
  `pnpm exec vitest run src/app/customers.test.ts src/app/create-app.test.ts`
  reported 46 passing HTTP tests.

| Command                                                                                                                                                                             | Result                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                                                                                                                                 | All matched files use Prettier code style.                                                                                                                                            |
| `pnpm verify`                                                                                                                                                                       | Typecheck, lint, 268 main tests in 23 files, 3 architecture tests, 9 strict OpenSpec items, OpenAPI, and skill checks passed. The main suite gained 4 tests from the baseline of 264. |
| `pnpm build`                                                                                                                                                                        | Typecheck and production TypeScript compilation passed.                                                                                                                               |
| `pnpm test:coverage`                                                                                                                                                                | 268 tests passed and shared line coverage was 98.01%.                                                                                                                                 |
| `pnpm test:coverage --coverage.include=src/modules/customers/**/*.ts --coverage.reporter=text`                                                                                      | Customer module line coverage was 98.71% (77/78), equal to baseline.                                                                                                                  |
| `pnpm test:integration`                                                                                                                                                             | 81 passed, equal to baseline. The 11 live ERP tests were skipped.                                                                                                                     |
| `pnpm test:container`                                                                                                                                                               | Production container smoke test passed after applying the four existing migrations to an isolated PostgreSQL instance.                                                                |
| `pnpm openapi:check`                                                                                                                                                                | The checked-in contract matched the executable schemas.                                                                                                                               |
| `pnpm exec openspec validate f04-customer-credit-api --strict --no-interactive`                                                                                                     | The change passed strict validation.                                                                                                                                                  |
| `pnpm exec vitest run --config vitest.integration.config.ts src/app/customers.integration.test.ts -t 'meets the authenticated search p95 target' --reporter=verbose --silent=false` | 1 benchmark passed. Search p50 was 16.15 ms and p95 was 30.32 ms, 0.64 ms above the 29.68 ms baseline and below the 2,000 ms target.                                                  |

The benchmark reused 120 customers, 468 receivables, 12 warmups, and 120
measured requests at concurrency one. The prior baseline ran under Node.js
22.23.2 in Docker Linux. The new measurement ran on the Fedora host against
PostgreSQL in Docker.

## Related artifacts

- [PR #11](https://github.com/citi-onboarding/PTA-Squad-Matheus-Lins-Backend/pull/11)
- [Proposal](../../openspec/changes/f04-customer-credit-api/proposal.md)
- [Design](../../openspec/changes/f04-customer-credit-api/design.md)
- [Credit specification](../../openspec/changes/f04-customer-credit-api/specs/customer-credit/spec.md)
- [Consultation specification](../../openspec/changes/f04-customer-credit-api/specs/customer-consultation/spec.md)
- [OpenSpec checklist](../../openspec/changes/f04-customer-credit-api/tasks.md)
- [Task and acceptance criteria](../tasks/customer-credit-api.md)
- [ADR 0008](../adr/0008-shared-credit-and-portfolio-rules.md)
- [Generated OpenAPI](../../openapi.json)

## Usage

Run the API against a disposable, migrated local database with ERP sync
disabled. Create three local accounts with roles SELLER (seller code `V01`),
MANAGER, and FINANCE. Create the two fictitious customers below, using the
required customer fields in the Prisma schema. Set their credit limit to
1,000,000 cents. Add OPEN (500,000), OVERDUE (250,000), and PAID (800,000)
titles for the first customer. Add one OVERDUE title of 1,200,000 cents for
the second. Set each overdue due instant to midnight Recife ten civil days
before the test date (03:00 UTC for contemporary dates).

| Code    | Legal name        | CNPJ           | Seller | Status  |
| ------- | ----------------- | -------------- | ------ | ------- |
| CLI-Á01 | Árvore Elétrica   | 01234567000189 | V01    | ACTIVE  |
| CLI-Á02 | Árvore Industrial | 01234567000260 | V02    | BLOCKED |

For each role, obtain a token via `POST /auth/login` with the local email
and password. Use the returned token as `TOKEN` in the commands below.

```sh
curl -i -G -H "Authorization: Bearer $TOKEN" --data-urlencode "q=arvore" "$BASE_URL/customers"
curl -i -G -H "Authorization: Bearer $TOKEN" --data-urlencode "q=cli-a01" "$BASE_URL/customers"
curl -i -G -H "Authorization: Bearer $TOKEN" --data-urlencode "q=01.234.567/0001-89" "$BASE_URL/customers"
curl -i -H "Authorization: Bearer $TOKEN" "$BASE_URL/customers/CLI-%C3%8101"
curl -i -H "Authorization: Bearer $TOKEN" "$BASE_URL/customers/CLI-%C3%8102"
```

1. The seller's list omits V02. The second detail request returns 403.
2. Manager and finance see both customers for `q=arvore` and with no `q`.
   Both can read the second detail and see `availableLimitCents: -200000`.
3. All three can read the first detail. Check availability 250000, subtotals
   500000 and 250000, and one overdue title with `daysOverdue: 10`.
4. Repeat the CNPJ search with `01234567000189` and check identical results
   and the leading zero in the response. Check `q=` and repeated `q` return
   400, an unmatched search returns an empty list, and an unknown code returns 404. Omit the token to check 401.
5. Match the response request ID to the application log and check that the
   CNPJ, customer code, search term, and token are absent from the log.

## Implementation notes

Additional ADR for the review corrections: Not applicable. The changes
restore existing request correlation and extend the existing dependency
injection pattern locally, with the same database adapter and business rules.

ADR 0008 records the durable credit and authorization invariants because
they affect future order consumers. The local candidate scan is bounded by
the authorized portfolio at the current scale. Upstream access-log
configuration remains a rollout consideration for GET query values.
