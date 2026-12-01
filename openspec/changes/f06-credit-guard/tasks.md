## 1. SDD

- [x] 1.1 Write proposal, order-credit-check spec, design, and tasks for F06 (US-006, RN-01, RN-02, RN-03, RN-12)
- [x] 1.2 Run `pnpm exec openspec validate f06-credit-guard --strict`

## 2. Red

- [x] 2.1 Developer writes the ERP client unit test: `listReceivables({ customer })` sends `cliente` on every page
- [x] 2.2 Developer writes the integration tests on Testcontainers Postgres with the real ERP client and a fake ERP `fetch`: allowed within the limit; credit-blocked above the limit with history (user and time); negative limit; second check adds no history; blocked, inactive, and missing customers return `CUSTOMER_NOT_ACTIVE` and keep the order DRAFT while the stored status is updated; a new ERP receivable and a legacy receivable count in the limit; 503 on every attempt and an invalid receivable return `ERP_UNAVAILABLE` without changes; blocks resolve instead of rejecting
- [x] 2.3 Add stubs with the final signatures (`customer-refresh.ts`, `erp-sync.refresh.ts`, `order-credit-check.ts`, the order repository, the app composition)
- [x] 2.4 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail (the unit test failed on its assertion; the 12 integration tests rejected with the stubs' `Not implemented` error, not on assertions — recorded in the review of 2026-12-01)
- [x] 2.5 After the self-review, developer adds tests for the ERP daily limit (failed with `RateLimitedError` before the fix), an invalid ERP customer, a credit-blocked order that fits again, a non-draft order above the limit, and an unknown order not calling the ERP

## 3. Green

- [x] 3.1 Add the `cliente` filter to `listReceivables`
- [x] 3.2 Implement `refreshCustomerFromErp` and `listUnpaidReceivables`
- [x] 3.3 Implement `checkOrderCredit`, `markCreditBlocked`, and the app composition
- [x] 3.4 Run `pnpm test` and `pnpm test:integration` and confirm every test passes

## 4. Refactor

- [x] 4.1 Remove duplication and clarify names without changing behavior
- [x] 4.2 Run `pnpm test` and `pnpm test:integration` and confirm the suites stay green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`
- [x] 5.2 Write `docs/changes/f06-credit-guard.md` from the template, evaluate the ADR, and update the index
- [x] 5.3 Review the change against the task text and its acceptance criteria

## 6. Review fixes (PR #12, 2026-12-01)

- [x] 6.1 SDD: write `docs/tasks/credit-guard.md`; update the proposal, the order-credit-check spec, and the design; add the erp-data-synchronization delta; run `pnpm exec openspec validate f06-credit-guard --strict`
- [x] 6.2 Red: developer writes integration tests for a CREDIT_BLOCKED and an AWAITING_FINANCE order rejected with `OrderNotDraftError` without calling the ERP; a receivable of another customer returning `ERP_UNAVAILABLE` with nothing stored; a customer and a receivable stored with a newer ERP update time winning over the ERP answer; and the guarded writes of customers and receivables in the erp-sync repository
- [x] 6.3 Red: developer completes the missing-customer test (`availableLimitCents`, `excessCents`, `customerStatus`, history) and adds a receivable stored as OPEN and returned as PAID by the ERP; both describe behavior that already exists and are expected to pass
- [x] 6.4 Red: run the narrowest integration commands and record the failing output (7 failed on assertions, 24 passed, including the two tests of 6.3)
- [x] 6.5 Green: reject non-DRAFT orders, check the `cliente` of every receivable, write and read the refresh in one transaction, and guard `saveCustomers` and `saveReceivables` by `erpUpdatedAt`
- [x] 6.6 Green: run the same commands and record the passing output (31 passed; `pnpm test` 270 passed; `pnpm test:integration` 113 passed)
- [x] 6.7 Refactor: name the refresh function `refreshCustomerFromErp` (approved by the project manager), fix the status-filter comment of `markCreditBlocked`, and extract the `storeCustomer` test helper; run the suites again
- [x] 6.8 Consolidation: run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, and `pnpm build`; update `docs/changes/f06-credit-guard.md`; evaluate the ADR for D8 (ADR 0009)
