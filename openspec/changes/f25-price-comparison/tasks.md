## 1. SDD

- [x] 1.1 Inspect US-025, RN-05, RN-13, and the F19 document read and draft confirmation paths. Complete the task, proposal, design, and delta spec.
- [x] 1.2 Review the proposed contract and obtain explicit approval to start Red.

## 2. Red

- [x] 2.1 Write focused tests in `order-proposal.test.ts` for signed deltas, zero, missing inputs, multiple line amounts, fractional quantities, metre-to-roll conversion, original and absent printed units, and preserved ERP totals and alerts.
- [x] 2.2 Extend `order-from-pdf.integration.test.ts` to verify detail serialization, a catalog price update between reads, confirmation after another price update, preservation of existing fields, and null proposals. Reuse the existing test database and synthetic extraction responses.
- [x] 2.3 Run the focused unit tests first and then the filtered integration tests. Capture assertion failures for the missing behavior and results for existing behavior before requesting Green approval.

## 3. Green

- [x] 3.1 After approval, add the pure calculation to `order-proposal.ts`, extend the response schema, and regenerate `openapi.json` with `pnpm openapi:generate`.
- [x] 3.2 Rerun the same tests and record the results before requesting Refactor approval.

## 4. Refactor

- [x] 4.1 After approval, review the calculation and response schema for duplication and clarity. Rerun the focused tests and record results.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` (including typecheck and strict OpenSpec validation), `pnpm test:coverage`, `pnpm build`, and the applicable integration gate. Record the results.
- [x] 5.2 Write the change summary, evaluate the need for an ADR, and review the diff against the contract and scope.
- [x] 5.3 Prepare the PR evidence.
- [ ] 5.4 Obtain explicit confirmation immediately before any archive move.
