## 1. SDD

- [x] 1.1 Write proposal, order-credit-check spec, design, and tasks for F06 (US-006, RN-01, RN-02, RN-03, RN-12)
- [x] 1.2 Run `pnpm exec openspec validate f06-credit-guard --strict`

## 2. Red

- [x] 2.1 Developer writes the ERP client unit test: `listReceivables({ customer })` sends `cliente` on every page
- [x] 2.2 Developer writes the integration tests on Testcontainers Postgres with the real ERP client and a fake ERP `fetch`: allowed within the limit; credit-blocked above the limit with history (user and time); negative limit; second check adds no history; blocked, inactive, and missing customers return `CUSTOMER_NOT_ACTIVE` and keep the order DRAFT while the stored status is updated; a new ERP receivable and a legacy receivable count in the limit; 503 on every attempt and an invalid receivable return `ERP_UNAVAILABLE` without changes; blocks resolve instead of rejecting
- [x] 2.3 Add stubs with the final signatures (`customer-refresh.ts`, `erp-sync.refresh.ts`, `order-credit-check.ts`, the order repository, the app composition)
- [x] 2.4 Run `pnpm test` and `pnpm test:integration` and confirm the new tests fail on assertions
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
