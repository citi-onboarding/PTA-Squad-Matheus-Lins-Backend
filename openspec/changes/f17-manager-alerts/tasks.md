## 1. SDD

- [x] 1.1 Incorporate the original task #43 card and document the existing task #34 convention for missing history.

## 2. Red

- [x] 2.1 Write tests for the approved calendar, strict threshold, repeated entry, current status, role restrictions, and response fields. Run the narrowest tests and record the expected failures.
- [x] 2.2 Present the failures and obtain approval for Green.

## 3. Green

- [x] 3.1 Add the minimal order read projection, business-day rule, manager route, and validated response. Regenerate OpenAPI and run the tests from Red.
- [x] 3.2 Present the results and obtain approval for Refactor.

## 4. Refactor

- [x] 4.1 Simplify the implementation where needed and rerun the affected tests.

## 5. Consolidation

- [x] 5.1 Run format check, verify, coverage, build, database integration, and strict OpenSpec validation.
- [x] 5.2 Record the backend evidence in the change summary and give the mobile implementation both API contracts.
