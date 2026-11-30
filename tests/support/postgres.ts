import { execSync } from "node:child_process";

import { GenericContainer, Wait } from "testcontainers";

export interface TestPostgres {
  url: string;
  stop(): Promise<void>;
}

/**
 * Starts a disposable, empty PostgreSQL for integration tests. When
 * `existingUrl` is set (an empty database the caller provides), no container
 * is started and `stop` does nothing.
 */
export async function startPostgres(
  name: string,
  existingUrl?: string,
): Promise<TestPostgres> {
  let url = existingUrl;
  let container: Awaited<ReturnType<GenericContainer["start"]>> | undefined;
  if (!url) {
    container = await new GenericContainer("postgres:17-alpine")
      .withEnvironment({
        POSTGRES_DB: name,
        POSTGRES_USER: name,
        POSTGRES_PASSWORD: name,
      })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forHealthCheck())
      .withHealthCheck({
        test: ["CMD-SHELL", `pg_isready -h 127.0.0.1 -U ${name} -d ${name}`],
        interval: 1000,
        timeout: 3000,
        retries: 20,
        startPeriod: 1000,
      })
      .start();
    url = `postgresql://${name}:${name}@${container.getHost()}:${container.getMappedPort(5432)}/${name}`;
  }

  return {
    url,
    stop: async () => {
      await container?.stop();
    },
  };
}

/** Applies every migration to the database at `url`. */
export function migrate(url: string): void {
  // Run through a shell so Windows resolves pnpm.cmd.
  execSync("pnpm db:migrate:deploy", {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
  });
}
