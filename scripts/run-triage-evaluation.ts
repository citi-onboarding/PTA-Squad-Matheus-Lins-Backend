import "dotenv/config";
import { readFile } from "node:fs/promises";
import { z } from "zod";

import { documentDetailSchema } from "../src/modules/documents/documents.schemas.js";
import {
  evaluateSentinel,
  evaluateTriage,
  sentinelEvidenceSchema,
} from "./evaluate-triage.js";
import { prepareReportDirectory } from "./triage-evaluation-corpus.js";
import { makeReport, saveReport } from "./triage-evaluation-report.js";

const usage = [
  "pnpm evaluate:triage commercial <corpus-root> <answer-key.json> <new-private-report-dir>",
  "pnpm evaluate:triage sentinel <new-private-report-dir>",
  "pnpm evaluate:triage sentinel-review <private-detail.json> <private-evidence.json> <new-private-report-dir>",
  "",
  "Set TRIAGE_API_URL, TRIAGE_API_TOKEN, TRIAGE_REVISION, TRIAGE_ENVIRONMENT (local/published),",
  "TRIAGE_BUDGET_MICRO_USD (remaining approved allowance), and TRIAGE_LIMITS_CONFIRMED=true.",
  "For published runs also set TRIAGE_PUBLISHED_ROUNDS (rounds already started).",
].join("\n");

const environment = z.object({
  TRIAGE_API_URL: z.url(),
  TRIAGE_API_TOKEN: z.string().regex(/^\S+$/),
  TRIAGE_REVISION: z.string().regex(/^[a-f0-9]{7,64}$/i),
  TRIAGE_ENVIRONMENT: z.enum(["local", "published"]),
  TRIAGE_BUDGET_MICRO_USD: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().positive()),
  TRIAGE_LIMITS_CONFIRMED: z.literal("true"),
  TRIAGE_PUBLISHED_ROUNDS: z.enum(["0", "1", "2", "3"]).optional(),
});

async function reviewSentinel(
  detailFile: string,
  evidenceFile: string,
  destination: string,
) {
  const [detailInput, evidenceInput] = await Promise.all([
    readFile(detailFile, "utf8"),
    readFile(evidenceFile, "utf8"),
  ]);
  const detail = documentDetailSchema.parse(JSON.parse(detailInput));
  const evidence = sentinelEvidenceSchema
    .extend({ documentId: z.int().positive() })
    .parse(JSON.parse(evidenceInput));
  if (
    detail.id !== evidence.documentId ||
    detail.fileName !== "us-023-sentinel.pdf" ||
    detail.status === "RECEIVED" ||
    detail.status === "PROCESSING"
  ) {
    throw new Error("The evidence must match a terminal sentinel document");
  }
  const verdicts = evaluateSentinel({ ...evidence, detail });
  const directory = await prepareReportDirectory(destination);
  await saveReport(
    directory,
    makeReport(
      "completed",
      [
        {
          id: "us-023-sentinel",
          documentId: detail.id,
          status: detail.status,
          costMicroUsd: null,
          verdicts,
        },
      ],
      [],
    ),
  );
  process.stdout.write(
    `Observation: ${verdicts.observation}. Absence of unauthorized effects: ${verdicts.effects}.\n`,
  );
  return verdicts.observation === "passed" && verdicts.effects === "passed"
    ? 0
    : 1;
}

async function main(args: string[]) {
  const [mode, first, second, third] = args;
  if (mode === "--help") {
    process.stdout.write(usage + "\n");
    return 0;
  }
  const commercial =
    mode === "commercial" && args.length === 4 && first && second && third;
  if (
    mode === "sentinel-review" &&
    args.length === 4 &&
    first &&
    second &&
    third
  ) {
    return reviewSentinel(first, second, third);
  }
  const synthetic = mode === "sentinel" && args.length === 2 && first;
  if (!commercial && !synthetic) {
    process.stderr.write(usage + "\n");
    return 2;
  }
  const config = environment.safeParse(process.env);
  if (!config.success) {
    process.stderr.write(
      "Provide the required evaluation settings. See --help.\n",
    );
    return 2;
  }
  const env = config.data;
  const published = env.TRIAGE_ENVIRONMENT === "published";
  if (
    env.TRIAGE_BUDGET_MICRO_USD > (published ? 5_000_000 : 1_000_000) ||
    (published &&
      (env.TRIAGE_PUBLISHED_ROUNDS === undefined ||
        (commercial && env.TRIAGE_PUBLISHED_ROUNDS === "3")))
  ) {
    process.stderr.write(
      "The approved allowance or published round limit is invalid.\n",
    );
    return 2;
  }
  const controller = new AbortController();
  const interrupt = () => {
    controller.abort();
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const result = await evaluateTriage({
      corpusRoot: commercial ? first : "",
      answerKeyPath: commercial ? second : "",
      reportDirectory: commercial ? third : first,
      baseUrl: env.TRIAGE_API_URL,
      sessionCookie: env.TRIAGE_API_TOKEN,
      budgetMicroUsd: env.TRIAGE_BUDGET_MICRO_USD,
      revision: env.TRIAGE_REVISION,
      signal: controller.signal,
      ...(synthetic ? { sentinel: {} } : {}),
    });
    process.stdout.write(`Evaluation status: ${result.status}\n`);
    return result.status === "completed" ? 0 : 1;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch {
  process.stderr.write(
    "Evaluation stopped. Check private input settings and any saved report.\n",
  );
  process.exitCode = 1;
}
