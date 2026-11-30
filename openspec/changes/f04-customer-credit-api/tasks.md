## 1. SDD

- [x] 1.1 Record the task using the CITi template and inspect the baseline, the
      PRD, the Prisma model, the ERP mapper, session requirements, and product search.
- [x] 1.2 Create the proposal, design, and the customer-credit and
      customer-consultation delta specs.
- [x] 1.3 Validate the complete change in strict mode.
- [x] 1.4 Present the Red scope in Brazilian Portuguese and receive explicit
      approval before writing any tests.

## 2. Red

- [x] 2.1 Write focused credit unit tests for the 250000-cent example, separate
      subtotals, paid exclusion, empty or paid-only inputs, and negative availability.
- [x] 2.2 Write credit unit tests for overdue title fields and sorting, ten Recife
      civil days, the 03:00 UTC date rollover, the due date itself, and synchronized
      statuses that disagree with the calendar.
- [x] 2.3 Write portfolio policy unit tests for seller exact match and mismatch,
      null or blank seller code, MANAGER and FINANCE access, and ADMIN denial.
- [x] 2.4 Write Supertest search cases for omitted, empty, whitespace-only,
      repeated, and trimmed q, no matches or empty portfolio, literal characters,
      name and code matching across accents and case, full and partial CNPJ with or
      without punctuation, original values, ordering with ties, all customer statuses,
      exact item fields, per-customer credit, and role and portfolio boundaries.
- [x] 2.5 Write Supertest detail cases for the exact successful payload and overdue
      breakdown, statuses, exact code and invalid code, cross-portfolio 403, and
      authorized missing customer 404. For both endpoints cover invalid sessions,
      forged role or seller input, ADMIN and unassigned sellers, safe generic 500
      responses, and log privacy on success or failure.
- [x] 2.6 Write PostgreSQL integration cases using the existing test harness for
      seller scoping, accent and CNPJ search, unique-code detail, amount and due
      timestamp round-trip, title ownership and status isolation, no customer or
      receivable writes, and bounded customer query counts for empty, one-customer,
      and multi-customer matches. Exercise the actual Prisma repository.
- [x] 2.7 Add contract assertions for the new paths, schemas, security, and
      responses, and prepare an authenticated HTTP p95 measurement with about 120
      customers and representative unpaid-title volumes. Record dataset, query mix
      (omitted q, name, code, CNPJ), warm-up, sample size, concurrency, environment,
      and nearest-rank p95. Exercise sellers and users with all-portfolio access.
- [x] 2.8 Run the narrowest credit and policy tests first, then the targeted HTTP,
      contract, and PostgreSQL tests. Record failure evidence against F04/US-004 and
      RN-01, RN-08, or RN-13 as appropriate. Explain the Green scope in Brazilian
      Portuguese and wait for explicit approval.

## 3. Green

- [x] 3.1 Implement the pure credit calculation and portfolio policy with the
      minimum behavior covered by Red.
- [x] 3.2 Implement read-only customer projections, portfolio filtering, search,
      and batched credit reads using the existing Prisma client.
- [x] 3.3 Wire the routes through app composition with bearer and role guards,
      Zod inputs and outputs, safe Problem Details, and sanitized logging.
- [x] 3.4 Register the schemas and regenerate OpenAPI. Run the targeted tests
      and record the passing output. Explain the Refactor scope in Brazilian
      Portuguese and wait for explicit approval.

## 4. Refactor

- [x] 4.1 Review duplication between list and detail, confirm module boundaries,
      and simplify only where the tests preserve behavior.
- [x] 4.2 Rerun the targeted suite and record the p95 and query-count results.

## 5. Consolidation

- [x] 5.1 Run the applicable repository gates, including format check, verify
      (with typecheck and OpenAPI checks), coverage, build, PostgreSQL integration,
      and strict validation of this change. Apply the container gate if delivery
      behavior changes.
- [x] 5.2 Record validation evidence in the change summary and capture the
      cross-feature credit and portfolio invariants in an ADR using the repository
      templates and indexes.

## 6. PR #11 review corrections — SDD

- [x] 6.1 Confirm both review findings in app composition and specify UUID
      correlation, log privacy, and the customer repository override.

## 7. PR #11 review corrections — Red

- [x] 7.1 Write HTTP regressions for valid, invalid, and absent request IDs,
      correlated response headers, logs, Problem Details, and log privacy.
- [x] 7.2 Write HTTP regressions for an injected customer repository in list
      and detail. Run the targeted tests, capture the expected failures,
      and request explicit approval for Green.

## 8. PR #11 review corrections — Green

- [x] 8.1 Implement UUID selection for customer requests and wire the optional
      customer repository with the existing Prisma default.
- [x] 8.2 Rerun the targeted tests, capture the passing results, and request
      explicit approval for Refactor.

## 9. PR #11 review corrections — Refactor

- [x] 9.1 Review request correlation, sanitization, and dependency wiring.
      Rerun the targeted tests after any structural changes.

## 10. PR #11 review corrections — Consolidation

- [x] 10.1 Run format, verify (including typecheck), coverage, PostgreSQL
      integration, container, build, OpenAPI, and strict OpenSpec gates.
- [x] 10.2 Rerun the search p95 measurement, compare with the baseline, and
      record the review feedback and validation results in the change summary.
