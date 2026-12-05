import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { isDisposableDatabaseUrl } from "../db/disposable-database";

function readEnvValue(key: string): string | undefined {
  const fromProcess = process.env[key];
  if (fromProcess !== undefined && fromProcess.length > 0) {
    return fromProcess;
  }

  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return undefined;
  }

  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`${key}=`));
  return line?.slice(key.length + 1).trim();
}

function resolveTestDatabaseUrl(): string {
  const explicit = readEnvValue("DATABASE_URL_TEST");
  if (explicit !== undefined) {
    return explicit;
  }

  const base = readEnvValue("DATABASE_URL");
  if (base === undefined) {
    throw new Error("Configure DATABASE_URL_TEST before running the tests.");
  }

  const url = new URL(base);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

/** Refuses to run tests against a non-disposable database, then migrates it. */
export default async function setup(): Promise<void> {
  const databaseUrl = resolveTestDatabaseUrl();
  if (!isDisposableDatabaseUrl(databaseUrl)) {
    throw new Error("Refusing to run tests: the test database must be local and end in _test or _dev.");
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), "drizzle") });
  } finally {
    await pool.end();
  }
}
