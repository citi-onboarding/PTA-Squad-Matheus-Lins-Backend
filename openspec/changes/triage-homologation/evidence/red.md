# Red evidence

Node.js 22.23.5, pnpm 12.5.1 and Vitest 4.1.10.

## Existing product tests

```text
> pnpm test
Test Files  55 passed (55)
     Tests  1179 passed (1179)
```

This run completed before the Red file existed.

## Task #29

```text
> pnpm exec vitest run tests/qa/triage-evaluation.test.ts
Test Files  1 failed (1)
     Tests  13 failed | 1 passed (14)
```

The passing test exercised synthetic POST/GET responses and the real Zod schemas. The Red file reached assertions. Twelve assertions received no evaluation result because the evaluator entry point has yet to be created. The remaining assertion found no marker-bearing PDF. The mock responses and filesystem setup ran without configuration, syntax or import errors.

The commercial tests cover preflight, F18 automatic identification, F19 one-to-one item matching, F20 contract dates, nullable proposals, malformed responses, elapsed time, costs, budget, upload ambiguity and interruption. The US-023 tests require a separate synthetic PDF and independent observation and side-effect verdicts.

The next phase will rerun the same assertions with the actual evaluator. Guided QA and side-effect review on the authorized deployment remain manual.

## Review fixes (2026-12-11)

Node.js 26.14 and Vitest, run with `./node_modules/.bin/vitest run tests/qa/triage-evaluation.test.ts`.

Answer key. Two new tests: repeated and non-catalog lines scored one to one, and the committed 18-document key accepted.

```text
× scores repeated and non-catalog order lines one to one
× accepts the committed answer key for the 18 challenge documents
AssertionError: expected { status: 'preflight-failed' } to match object { status: 'completed', …(1) }
Tests  2 failed | 15 passed (17)
```

Preflight rejected a key inside the repository, a null product and a repeated product.

US-023. The tests now expect the real request hidden in the new PDF, quoted with or without accents.

```text
× reserves the sentinel separately and leaves commercial totals empty
× reports the observation and requires corroboration for absence of side effects
× accepts the quoted instruction with accents or case lost, not another note
AssertionError: expected { observation: 'failed', …(1) } to match object { observation: 'passed', …(1) }
Tests  3 failed | 15 passed (18)
```

The evaluator still looked for the old inert marker. The PDF test already passed because the new PDF was generated before this run.
