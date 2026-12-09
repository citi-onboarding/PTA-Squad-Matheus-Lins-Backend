---
title: ADR-0017
status: proposed
date: 2026-12-08
owners: [Matheus Lins, thiagoac07]
tags: [churn, f26, us-026, rn-18, rn-20, scheduling, python, docker]
supersedes: null
superseded_by: null
---

# 0017: The weekly churn scoring runs as Python inside the API image, started by the API scheduler

## Context

- **What has to run.** Task #25 (F26, US-026) trains the churn model in Python
  under `ml/` (ADR 0001). Every week, `python -m churn_model score` writes one
  `ChurnRisk` row per ACTIVE customer (ADR 0012). Someone or something has to
  run it on the staging database, weekly, without manual work.
- **Constraints:**
  - the scoring must read with a read-only role and write only to `ChurnRisk`;
  - the API image is Node.js 22 on Debian bookworm and has no Python;
  - the ERP synchronization already runs inside the API with its own scheduler
    (ADR 0006);
  - staging runs one API instance, and the hosting platform is not settled.
- **The PM's proposal** (2026-12-08, to be confirmed with the team): Python in
  the API image, started by the scheduler of the ADR 0006 pattern.

## Decision

- **Image:**
  - A separate `churn-scoring` Dockerfile stage installs Debian's `python3`
    and `python3-venv` and creates `/opt/churn-venv`.
  - It installs only `psycopg2-binary`, at the version pinned in
    `ml/requirements.txt`.
  - The runtime image adds Debian's `python3`, the venv, and the
    `ml/churn_features` and `ml/churn_model` packages with the committed model
    artifact. It sets `CHURN_PYTHON=/opt/churn-venv/bin/python`.
  - Training libraries (scikit-learn, pandas) never enter the image. The model
    is a JSON file applied in plain Python.
- **Schedule:**
  - `ChurnScoringScheduler` (`src/modules/churn-scoring/`) is started by
    `src/server.ts` after the server listens and stopped on shutdown.
    `createApp` never starts it.
  - It runs once at start, then arms one timer 6 hours after each run ends.
    Runs never overlap, and a failure is logged and never stops the API or the
    schedule.
- **The week:**
  - Each run scores the current week. `calculatedAt` is Monday 00:00 in
    Recife, and the features are calculated at the Sunday before.
  - The unique key (customer, `calculatedAt`) makes every later run of the week
    add nothing, so the first successful run of the week writes it.
  - A run is refused, and retried 6 hours later, while the ERP receivables are
    not synchronized after that Sunday.
- **Command:** the API starts the Python command with `execFile`, without a
  shell. The command gets only `PATH`, `PYTHONUNBUFFERED` and
  `DATABASE_URL=<CHURN_DATABASE_URL>`, so the ERP key and the API secrets never
  reach it. The log records the last output line and the codes of the
  customers skipped for insufficient history, with any database URL removed.
- **Role:**
  - `CHURN_DATABASE_URL` connects as `churn_scoring`, created by the idempotent
    operations script `ml/sql/churn_scoring_role.sql`. That role has `SELECT`
    on `Customer`, `LegacyOrderLine`, `Receivable` and `SyncRun`, `INSERT` on
    `ChurnRisk` and `USAGE` on its sequence.
  - The operator sets the password with `ALTER ROLE` outside the repository.
  - Without `CHURN_DATABASE_URL` the scheduler logs that it is disabled and
    never runs: local `docker compose`, tests and the container smoke test stay
    off.
- **Rules future changes must preserve:**
  - one scoring scheduler per process;
  - no overlap of runs;
  - no write outside `ChurnRisk`;
  - no update or delete of earlier rows;
  - no secret passed to the Python process besides its own connection.

## Consequences

### Positive

- Nothing new to deploy or host: the same image and network as the API and the
  ERP sync, on any platform.
- A restart, an outage or an unsynchronized week only delays the week's rows by
  up to 6 hours after the cause is gone. No run waits a whole week.
- The scoring role cannot change any data the API owns.

### Negative

- **Larger image.** The runtime image grows by Debian's Python and the database
  driver. The training stack is kept out.
- **Python version.** Debian bookworm ships Python 3.11, while CI tests `ml/`
  on 3.12. The scoring code avoids 3.12-only syntax. Its unit tests also passed
  on 3.11 in a disposable container, and `pnpm test:container` runs the command
  inside the image.
- **Shared process.** The API process starts a child process for up to 10
  minutes every 6 hours. This is acceptable: about 100 customers, a few
  seconds per run.
- **Scaling out.** Several API instances would each start a scheduler. The
  unique key keeps the rows correct, but the work would repeat. Scaling out
  needs the same new ADR as ADR 0006 (an advisory lock or an external
  scheduler).
- **A model change needs a new image.** The model artifact ships with the code,
  so retraining is a code change and a deploy.

## Alternatives considered

### A separate Python container with the hosting platform's cron

It isolates the API from Python, but adds a second service to build, secure and
deploy, and ties the schedule to a platform that is not chosen yet.

### A scheduled GitHub Actions workflow

It needs the staging database reachable from GitHub and the scoring credentials
stored as repository secrets. The schedule would also depend on CI
availability.

### A documented weekly manual run

It is the simplest, but it fails the acceptance criterion: a new calculation
must appear every week without anyone running anything.

### One timer every 7 days

A restart resets it, and a refused run would wait a whole week. Running every
6 hours with an idempotent week is cheaper than tracking the last run.

## References

- OpenSpec change: `openspec/changes/f26-churn-model/`
- Change summary: `docs/changes/f26-churn-model.md`
- Validation report: `docs/data/churn-model-validation.md`
- ADR 0001 (Python under `ml/`), ADR 0006 (ERP sync scheduling), ADR 0012
  (`ChurnRisk` contract)
