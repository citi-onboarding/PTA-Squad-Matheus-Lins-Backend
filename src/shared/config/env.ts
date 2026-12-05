import { z } from "zod";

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
