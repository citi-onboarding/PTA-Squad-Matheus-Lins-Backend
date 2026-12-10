# Refactor evidence

The Green-to-Refactor transition was explicitly approved on December 9, 2026.
The review used main at `08310fd` and the v2 Green at `a123f29`. The
existing split between the CLI, evaluator, corpus and reports was retained.
Production code required no structural edits. The documentation now links the
PRD Must baseline and the two session scripts.

The API adapter uses the deployed upload and detail schemas, Bearer
authentication and a single upload attempt per document. Reports use opaque
aliases and estimates. The operator must verify provider limits including
physical retries and reconcile shared spend before running. The two US-023
verdicts require independent evidence. Offline scenarios do not establish a
deployed verdict.

The focused suite ran with V8 coverage scoped to `scripts/*triage*.ts` and
zero threshold overrides for this diagnostic run.

```sh
pnpm exec vitest run tests/qa/triage-evaluation.test.ts --coverage \
  --coverage.include='scripts/*triage*.ts' \
  --coverage.thresholds.lines=0 --coverage.thresholds.functions=0 \
  --coverage.thresholds.statements=0 --coverage.thresholds.branches=0
```

```text
Test Files  1 passed (1)
     Tests  15 passed (15)
Statements  77.93% (226/290)
Branches    65.25% (154/236)
Functions   90.56% (48/53)
Lines       78.96% (214/271)
```

The CLI wrapper `run-triage-evaluation.ts` had 0% direct unit coverage.
Repository coverage includes only `src/shared/**/*.ts`.
