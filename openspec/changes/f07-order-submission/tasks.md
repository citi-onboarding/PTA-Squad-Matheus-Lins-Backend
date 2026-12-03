## 1. SDD

- [x] 1.1 Inspect F05, F06, the ERP adapter, the PRD, and the public ERP Swagger. Record the missing references and the status of the idempotency probe branch in the task.
- [x] 1.2 Draft the task, proposal, design, and traceable acceptance scenarios AC01–AC24.
- [x] 1.3 Run strict OpenSpec validation.
- [x] 1.4 Record the official replay evidence from the project manager and its limits.
- [x] 1.5 Record the human authorization to start Red after validating the updated SDD.
- [ ] 1.6 Resolve implementation policy for stale recovery and F05 draft coordination before release. Preserve the key when earlier acceptance remains possible. Confirmation binding (`confirmPrices` confirms the latest review), retry after a price change (ordinary review, then same key), and business-block status (422, including `ERP_UNAVAILABLE`) follow the F07 task contract.

## 2. Red

- [x] 2.1 Write negative-first tests for ERP product lookup, validated ERP order creation, required headers, payload shape, and transport classification against the Swagger.
- [x] 2.2 Write PostgreSQL-backed HTTP tests for AC01–AC05, AC08, AC19–AC22, and concurrent item edits. Gate independent API requests so they overlap and inspect the committed key through an independent database connection before responding to the ERP call.
- [x] 2.3 Write failure and recovery tests for AC06–AC09, AC14–AC15, and AC23–AC24, including a possibly accepted attempt followed by 422, invalid acceptance data, and failed local finalization. Exact stale recovery and retention tests follow the decision in 1.6.
- [x] 2.4 Write price, confirmation, and credit tests for AC10–AC13 and AC16–AC18, including repeat calls without confirmation, a price that changes again, and a portfolio move found on refresh.
- [x] 2.5 Run the narrow tests and record behavior failures separately from fixture or environment failures in [RED evidence](red-evidence.md).
- [x] 2.6 Align price confirmation with the task contract: a bare `confirmPrices: true` confirms the latest review, and an optional `priceReviewId` must match it.
- [x] 2.7 Obtain the Green checkpoint after the human review of the RED evidence.

## 3. Green

- [x] 3.1 Implement ERP product lookup and order creation through the existing adapter and validate responses. Apply the agreed retry rules and preserve ambiguity across attempts.
- [x] 3.2 Implement the additive persistence needed for the exact submission snapshot, acquisition, and recovery. Serialize acquisition and finalization against edits and competing submissions.
- [x] 3.3 Implement submission, confirmed price review and fresh credit checking, role and portfolio access, refusal, and recovery through the order module.
- [x] 3.4 Add the Zod route contracts and Problem Details, wire the app dependencies, and regenerate the portal OpenAPI.
- [x] 3.5 Run the Red commands again and record real passing output in [GREEN evidence](green-evidence.md).
- [x] 3.6 Obtain the Refactor checkpoint after the human review of the GREEN evidence.

## 4. Refactor

- [x] 4.1 Review dependency wiring, transitions, concurrency, and reuse of credit and portfolio rules. Keep observable behavior equivalent.
- [x] 4.2 Rerun the focused tests and record evidence.
- [x] 4.3 Request independent reviews of concurrency, authorization, and test fidelity. Correct any in-scope findings and rerun their validations.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` (including typecheck), `pnpm test:integration`, `pnpm test:coverage`, `pnpm build`, `pnpm openapi:check`, `pnpm test:container`, and strict OpenSpec validation. Record the output of each.
- [ ] 5.2 Review the proposed ADR 0011, including its retention and reconciliation conditions, before accepting it. The ADR and index are recorded.
- [x] 5.3 Write the change summary from real test and review evidence, update its index, and prepare commit groups and the PR description for the human owner.
