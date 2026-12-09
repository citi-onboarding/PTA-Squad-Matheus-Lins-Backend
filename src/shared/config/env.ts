import { z } from "zod";

import { AI_MODELS } from "../ai/ai-agent.js";

/** An empty value, as in .env.example, means unset. */
const emptyAsUnset = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  SERVER_HOST: z.string().min(1).default("0.0.0.0"),
  SERVER_PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.url().startsWith("postgresql://"),
  ERP_BASE_URL: z.url(),
  ERP_API_KEY: z.string().min(1),
  // Set only with an externally verified minimum ERP key retention.
  ERP_ORDER_REPLAY_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .optional(),
  /** Optional: without it the API starts and agent runs end FAILED (F23, RN-14). */
  ANTHROPIC_API_KEY: z.preprocess(emptyAsUnset, z.string().trim().optional()),
  /** Optional; the adapter defaults to claude-haiku-5-5 (ADR 0014). */
  AI_MODEL: z.preprocess(emptyAsUnset, z.enum(AI_MODELS).optional()),
  /**
   * US$ the agent runs of this environment may cost in all (F23, PM limits of
   * 2026-12-04): 1 locally per person, 5 in the published environment.
   */
  AI_BUDGET_USD: z.preprocess(
    emptyAsUnset,
    z.coerce.number().nonnegative().default(1),
  ),
  /** Reverse proxies in front of the API, passed to Express `trust proxy`. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Minutes between ERP synchronizations after a success (F02). */
  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(60),
  /** Minutes before the next ERP synchronization after a failure (F02). */
  SYNC_RETRY_MINUTES: z.coerce.number().int().min(1).default(10),
  /** `z.coerce.boolean()` would read "false" as true, so only the two words are accepted. */
  SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  /**
   * Connection of the churn scoring role (ADR 0018). Unset, the weekly
   * scoring stays off.
   */
  CHURN_DATABASE_URL: z.preprocess(
    emptyAsUnset,
    z.url().startsWith("postgresql://").optional(),
  ),
  /** Python that runs `python -m churn_model score`; the image sets its venv. */
  CHURN_PYTHON: z.string().min(1).default("python3"),
});

export type Environment = z.infer<typeof envSchema> & { corsOrigins: string[] };

export function parseEnvironment(input: NodeJS.ProcessEnv): Environment {
  const parsed = envSchema.parse(input);
  const corsOrigins = parsed.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (corsOrigins.length === 0) {
    throw new Error("CORS_ORIGINS must contain at least one origin.");
  }

  return { ...parsed, corsOrigins };
}

export const env = parseEnvironment(process.env);
