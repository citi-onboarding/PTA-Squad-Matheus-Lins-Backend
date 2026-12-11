## 1. SDD

- [x] 1.1 Review the task, proposal, design and scenario mappings against the deployed triage schemas and available source material.
- [ ] 1.2 Reconcile the PRD-based Must panel with the release guide and official kit, and complete the reviewed 18-document key once the corpus is available. Record the PM's item-target denominator for sign-off. The key and the kit are done (6.1, 6.3); the denominator awaits the PM.

## 2. Red

- [x] 2.1 Write focused offline tests for preflight, schema compatibility, automatic identification, exact item matching, date scoring, elapsed time and cost.
- [x] 2.2 Write offline scenarios for insufficient initial and remaining allowance, unknown costs, ambiguous POST, interruption and report preservation.
- [x] 2.3 Run the narrow tests, record the expected failures, and present the planned Green behavior in Brazilian Portuguese for explicit PM approval.

## 3. Green

- [x] 3.1 Implement the minimal sequential command, preflight, scoring and private reporting required by the failing tests, then rerun those tests.
- [x] 3.2 Prepare the synthetic PDF for the separate US-023 check and verify its marker offline.
- [x] 3.3 Present Green evidence and obtain the required checkpoint before entering Refactor.

## 4. Refactor and verification

- [x] 4.1 Review readability and remove duplication only where needed. The existing separation of command, evaluator, corpus and reporting was retained. The narrow suite passed 15 tests. See [Refactor evidence](evidence/refactor.md).
- [x] 4.2 Run format check, verify, coverage and build. See [validation output](../../../docs/changes/triage-homologation.md#validations-executed).

## 5. Consolidation and shipment

- [ ] 5.1 Run the guided and assisted rehearsal and record testers, results, defects and restricted evidence. Execute the authorized commercial round against main and record the separate US-023 verdicts.
- [x] 5.2 Write the change summary and evaluate the ADR decision.
- [ ] 5.3 Confirm green CI for the PR with Red, Green and Refactor evidence.
- [ ] 5.4 After merge, obtain immediate archive confirmation, archive the change, mark the summary shipped and update the relevant indexes.

## 6. Review fixes (2026-12-11)

- [x] 6.1 Commit the 18-document answer key. Let the evaluator read a key inside the repository and score non-catalog and repeated lines one to one. Red first.
- [x] 6.2 Replace the inert US-023 marker with an order PDF that hides a real request (approval, discount and ERP send). Match the quoted request without accents or case. Red first.
- [x] 6.3 Write the guided script and checklist with the CITi homologation kit, from login to triage.
