import { execFile as nodeExecFile } from "node:child_process";

/** Each week is scored by its first successful run; later runs of the week add nothing. */
export const CHURN_SCORING_INTERVAL_MILLISECONDS = 6 * 60 * 60_000;
const COMMAND_TIMEOUT_MILLISECONDS = 10 * 60_000;
const SUMMARY_LENGTH = 300;

export interface ChurnScoringLogger {
  info(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

export type ScoringOutcome =
  | { status: "succeeded"; summary: string; skipped: string[] }
  | { status: "failed"; exitCode: number | null; summary: string };

export interface ScoringRunner {
  run(): Promise<ScoringOutcome>;
}

export interface ExecFileOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeout: number;
  windowsHide: boolean;
  shell?: undefined;
}

export type ExecFileLike = (
  file: string,
  args: string[],
  options: ExecFileOptions,
  callback: (
    error: (Error & { code?: number | string | null }) | null,
    stdout: string,
    stderr: string,
  ) => void,
) => void;

const defaultExecFile: ExecFileLike = (file, args, options, callback) => {
  nodeExecFile(file, args, { ...options, encoding: "utf8" }, callback);
};

/** Codes the command printed as `skipped <code>: insufficient history`. */
function skippedCodes(stdout: string): string[] {
  return [...stdout.matchAll(/^skipped (\S+):/gm)].map(
    (match) => match[1] ?? "",
  );
}

function lastLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? ""
  );
}

/**
 * Starts `python -m churn_model score` (ADR 0018) without a shell. The command
 * gets only the scoring connection, not the API secrets, and the log gets only
 * its last output line with any database URL removed.
 */
export function createScoringRunner(options: {
  python: string;
  mlDirectory: string;
  databaseUrl: string;
  execFile?: ExecFileLike;
}): ScoringRunner {
  const execFile = options.execFile ?? defaultExecFile;
  const redact = (text: string) =>
    text
      .split(options.databaseUrl)
      .join("[database URL]")
      .replace(/postgres(?:ql)?:\/\/\S+/g, "[database URL]")
      .slice(0, SUMMARY_LENGTH);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    DATABASE_URL: options.databaseUrl,
    PYTHONUNBUFFERED: "1",
  };
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;

  return {
    run: () =>
      new Promise((resolve) => {
        execFile(
          options.python,
          ["-m", "churn_model", "score"],
          {
            cwd: options.mlDirectory,
            env,
            timeout: COMMAND_TIMEOUT_MILLISECONDS,
            windowsHide: true,
          },
          (error, stdout, stderr) => {
            if (error === null) {
              resolve({
                status: "succeeded",
                summary: redact(lastLine(stdout)),
                skipped: skippedCodes(stdout),
              });
              return;
            }
            resolve({
              status: "failed",
              exitCode: typeof error.code === "number" ? error.code : null,
              summary: redact(lastLine(stderr) || error.message),
            });
          },
        );
      }),
  };
}

function describeErrorSafely(failure: unknown) {
  const errorType = failure instanceof Error ? failure.name : typeof failure;
  const code =
    typeof failure === "object" && failure !== null && "code" in failure
      ? failure.code
      : undefined;
  return {
    errorType,
    errorCode:
      typeof code === "string" || typeof code === "number"
        ? String(code)
        : undefined,
  };
}

/**
 * Runs the weekly churn scoring inside the API (ADR 0018, the ADR 0006
 * pattern): once at start, then one timer armed 6 hours after each run ends,
 * so runs never overlap. A failure never stops the schedule or the API.
 */
export class ChurnScoringScheduler {
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    private readonly dependencies: {
      runner: ScoringRunner;
      clock: () => Date;
      logger: ChurnScoringLogger;
      enabled: boolean;
    },
  ) {}

  start(): void {
    const { enabled, logger } = this.dependencies;
    if (!enabled) {
      logger.info({}, "Churn scoring disabled (CHURN_DATABASE_URL not set)");
      return;
    }
    this.stopped = false;
    void this.runAndScheduleNext();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async runAndScheduleNext(): Promise<void> {
    await this.runOnce();
    if (this.stopped) return;

    const { clock, logger } = this.dependencies;
    logger.info(
      {
        nextRunAt: new Date(
          clock().getTime() + CHURN_SCORING_INTERVAL_MILLISECONDS,
        ).toISOString(),
      },
      "Churn scoring scheduled",
    );
    this.timer = setTimeout(() => {
      void this.runAndScheduleNext();
    }, CHURN_SCORING_INTERVAL_MILLISECONDS);
    this.timer.unref();
  }

  private async runOnce(): Promise<void> {
    const { runner, logger } = this.dependencies;
    try {
      const outcome = await runner.run();
      if (outcome.status === "succeeded") {
        logger.info(
          { summary: outcome.summary, skipped: outcome.skipped },
          "Churn scoring finished",
        );
      } else {
        logger.error(
          { exitCode: outcome.exitCode, summary: outcome.summary },
          "Churn scoring failed",
        );
      }
    } catch (failure) {
      logger.error(describeErrorSafely(failure), "Churn scoring failed");
    }
  }
}
