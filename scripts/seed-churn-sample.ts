import "dotenv/config";

import { seedChurnSample } from "../src/modules/churn-risks/churn-risk-sample.js";
import { env } from "../src/shared/config/env.js";
import { createDatabase } from "../src/shared/database/create-database.js";

// Writes sample churn results for the local database (`pnpm db:seed:churn`, F27)
// so screens can be built before the model exists. It refuses NODE_ENV=production
// before the first query, and every row carries the model version `local-sample`.
const database = createDatabase(env.DATABASE_URL);

try {
  const written = await seedChurnSample(database, {
    nodeEnv: env.NODE_ENV,
    now: new Date(),
  });
  process.stdout.write(`sample churn results in place: ${String(written)}\n`);
} catch (error) {
  process.stderr.write(
    `sample churn data failed: ${error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exitCode = 1;
} finally {
  await database.$disconnect();
}
