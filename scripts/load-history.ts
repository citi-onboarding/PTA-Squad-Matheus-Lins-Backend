import "dotenv/config";

import { join, resolve } from "node:path";

import { runHistoryLoad } from "../src/modules/history-load/history-load.output.js";
import {
  LEGACY_FILES,
  readCustomerRegister,
  readLegacyOrders,
  readReceivables,
} from "../src/modules/history-load/history-load.readers.js";
import { PrismaHistoryLoadRepository } from "../src/modules/history-load/history-load.repository.js";
import { HistoryLoadService } from "../src/modules/history-load/history-load.service.js";
import { env } from "../src/shared/config/env.js";
import { createDatabase } from "../src/shared/database/create-database.js";
import { createLogger } from "../src/shared/logging/logger.js";

// Loads the legacy customer register and receivables (`pnpm load:history [folder]`,
// default `ml/data/raw`). Prints only what `runHistoryLoad` returns — counts,
// the failing file, or `history load failed` — never row contents, company
// names, or CNPJs (RN-16).
const folder = resolve(process.argv[2] ?? "ml/data/raw");
const database = createDatabase(env.DATABASE_URL);
const service = new HistoryLoadService({
  files: {
    readCustomerRegister: () =>
      readCustomerRegister(join(folder, LEGACY_FILES.customers)),
    readOrders: () => readLegacyOrders(join(folder, LEGACY_FILES.orders)),
    readReceivables: () =>
      readReceivables(join(folder, LEGACY_FILES.receivables)),
  },
  repository: new PrismaHistoryLoadRepository(database),
  clock: () => new Date(),
  logger: createLogger(env),
});

try {
  const { lines, exitCode } = await runHistoryLoad(service);
  for (const line of lines) process.stdout.write(`${line}\n`);
  process.exitCode = exitCode;
} finally {
  await database.$disconnect();
}
