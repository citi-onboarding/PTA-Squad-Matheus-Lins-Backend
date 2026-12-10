import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHURN_SCORING_INTERVAL_MILLISECONDS,
  ChurnScoringScheduler,
  createScoringRunner,
} from "./churn-scoring.scheduler.js";
import type {
  ChurnScoringLogger,
  ExecFileLike,
  ScoringOutcome,
} from "./churn-scoring.scheduler.js";

const HOUR = 60 * 60_000;
const DATABASE_URL =
  "postgresql://churn_scoring:synthetic-secret@db.internal:5432/distrilux";

function setup(enabled = true) {
  const runner = {
    run: vi.fn<() => Promise<ScoringOutcome>>(() =>
      Promise.resolve({
        status: "succeeded",
        summary: "2 rows written",
        skipped: [],
      }),
    ),
  };
  const logger = {
    info: vi.fn<ChurnScoringLogger["info"]>(),
    error: vi.fn<ChurnScoringLogger["error"]>(),
  };
  const scheduler = new ChurnScoringScheduler({
    runner,
    clock: () => new Date(),
    logger,
    enabled,
  });
  return { runner, logger, scheduler };
}

async function advance(milliseconds: number) {
  await vi.advanceTimersByTimeAsync(milliseconds);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("F26 / US-026 weekly churn scoring schedule (ADR 0018)", () => {
  it("runs every 6 hours, so each week is scored on its first successful run", () => {
    expect(CHURN_SCORING_INTERVAL_MILLISECONDS).toBe(6 * HOUR);
  });

  it("runs when started and again 6 hours after the end, not before", async () => {
    const { runner, scheduler } = setup();

    scheduler.start();
    await advance(0);
    expect(runner.run).toHaveBeenCalledTimes(1);

    await advance(6 * HOUR - 1);
    expect(runner.run).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(runner.run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("counts the interval from the end of a long run and never overlaps", async () => {
    const { runner, scheduler } = setup();
    runner.run.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve({ status: "succeeded", summary: "done", skipped: [] });
          }, 2 * HOUR),
        ),
    );

    scheduler.start();
    await advance(8 * HOUR - 1);
    expect(runner.run).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(runner.run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("is disabled without CHURN_DATABASE_URL and never runs", async () => {
    const { runner, logger, scheduler } = setup(false);

    scheduler.start();
    await advance(14 * 24 * HOUR);

    expect(runner.run).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      {},
      "Churn scoring disabled (CHURN_DATABASE_URL not set)",
    );
  });

  it("logs a failed run and keeps the schedule", async () => {
    const { runner, logger, scheduler } = setup();
    runner.run.mockResolvedValueOnce({
      status: "failed",
      exitCode: 1,
      summary: "Order coverage ends on 2026-12-05.",
    });

    scheduler.start();
    await advance(0);
    expect(logger.error).toHaveBeenCalledWith(
      { exitCode: 1, summary: "Order coverage ends on 2026-12-05." },
      "Churn scoring failed",
    );
    await advance(6 * HOUR);
    expect(runner.run).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("keeps the schedule when a run throws, logging only the error type", async () => {
    const { runner, logger, scheduler } = setup();
    runner.run.mockRejectedValueOnce(
      Object.assign(new Error(`spawn failed for ${DATABASE_URL}`), {
        code: "ENOENT",
      }),
    );

    scheduler.start();
    await advance(0);
    await advance(6 * HOUR);

    expect(runner.run).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      { errorType: "Error", errorCode: "ENOENT" },
      "Churn scoring failed",
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      "synthetic-secret",
    );
    scheduler.stop();
  });

  it("logs the codes of the customers skipped for insufficient history", async () => {
    const { runner, logger, scheduler } = setup();
    runner.run.mockResolvedValueOnce({
      status: "succeeded",
      summary: "1 rows written, 0 already present, 1 skipped",
      skipped: ["C-NEW"],
    });

    scheduler.start();
    await advance(0);

    expect(logger.info).toHaveBeenCalledWith(
      {
        summary: "1 rows written, 0 already present, 1 skipped",
        skipped: ["C-NEW"],
      },
      "Churn scoring finished",
    );
    scheduler.stop();
  });

  it("stops scheduling after stop()", async () => {
    const { runner, scheduler } = setup();

    scheduler.start();
    await advance(0);
    scheduler.stop();
    await advance(24 * HOUR);

    expect(runner.run).toHaveBeenCalledTimes(1);
  });
});

describe("F26 / US-026 scoring command runner", () => {
  function fakeExecFile(result: {
    error?: Error & { code?: number | string };
    stdout?: string;
    stderr?: string;
  }) {
    return vi.fn<ExecFileLike>((_file, _args, _options, callback) => {
      callback(result.error ?? null, result.stdout ?? "", result.stderr ?? "");
    });
  }

  it("starts the Python command without a shell, with the scoring connection only", async () => {
    const execFile = fakeExecFile({
      stdout:
        "skipped C-NEW: insufficient history (first invoiced purchase under 90 days)\n" +
        "skipped C-NEVER: insufficient history (first invoiced purchase under 90 days)\n" +
        "Scored week 2026-12-07T03:00:00Z: 2 rows written, 0 already present, 2 skipped\n",
    });
    const runner = createScoringRunner({
      python: "/opt/churn-venv/bin/python",
      mlDirectory: "/app/ml",
      databaseUrl: DATABASE_URL,
      execFile,
    });

    await expect(runner.run()).resolves.toEqual({
      status: "succeeded",
      summary:
        "Scored week 2026-12-07T03:00:00Z: 2 rows written, 0 already present, 2 skipped",
      skipped: ["C-NEW", "C-NEVER"],
    });
    const call = execFile.mock.lastCall;
    expect(call?.slice(0, 2)).toEqual([
      "/opt/churn-venv/bin/python",
      ["-m", "churn_model", "score"],
    ]);
    const options = call?.[2];
    expect(options?.cwd).toBe("/app/ml");
    expect(options?.env.DATABASE_URL).toBe(DATABASE_URL);
    expect(options?.env.ERP_API_KEY).toBeUndefined();
    expect(options?.shell).toBeUndefined();
    expect(options?.timeout).toBe(10 * 60_000);
  });

  it("reports a failed command with its exit code and a summary without secrets", async () => {
    const runner = createScoringRunner({
      python: "python3",
      mlDirectory: "/app/ml",
      databaseUrl: DATABASE_URL,
      execFile: fakeExecFile({
        error: Object.assign(new Error("Command failed"), { code: 1 }),
        stderr: `Traceback\nconnection to ${DATABASE_URL} failed\n`,
      }),
    });

    const outcome = await runner.run();

    expect(outcome).toMatchObject({ status: "failed", exitCode: 1 });
    expect(JSON.stringify(outcome)).not.toContain("synthetic-secret");
    expect(JSON.stringify(outcome)).toContain("[database URL]");
  });
});
