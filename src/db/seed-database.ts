import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { openOwnerDatabase } from "../cli/owner-database";

type EnvRecord = Readonly<Record<string, string | undefined>>;

/**
 * Loads missing environment variables from a local `.env` file when running standalone via `tsx`.
 * A `DATABASE_URL` already in the environment (the E2E setup) means the caller chose the database.
 */
export function loadLocalEnvIfNeeded(): void {
  if (process.env.DATABASE_URL !== undefined) {
    return;
  }

  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }

  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    const eqIndex = line.indexOf("=");
    if (line.startsWith("#") || eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (process.env[key] === undefined) {
      process.env[key] = line.slice(eqIndex + 1).trim();
    }
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

/**
 * The seed creates clinics and writes across them, which only the schema owner may do. The app's
 * `DATABASE_URL` runs as `clinica_chang_app` (ticket 16), so the owner's `MIGRATION_DATABASE_URL`
 * wins; `DATABASE_URL` remains the fallback, as the E2E setup passes the owner there.
 */
export function seedDatabaseUrl(env: EnvRecord): string {
  const url = nonEmpty(env.MIGRATION_DATABASE_URL) ?? nonEmpty(env.DATABASE_URL);
  if (url === undefined) {
    throw new Error("Set MIGRATION_DATABASE_URL (the schema owner) to seed the database.");
  }
  return url;
}

type OwnerDatabase = ReturnType<typeof openOwnerDatabase>;

/**
 * The seed's owner handle: the local `.env` when run standalone, then `seedDatabaseUrl`, opened
 * like the `pnpm clinic:*` operator commands. `url` is the database it writes to.
 */
export function openSeedOwnerDatabase(): OwnerDatabase & { readonly url: string } {
  loadLocalEnvIfNeeded();
  const url = seedDatabaseUrl(process.env);
  const owner = openOwnerDatabase({ ...process.env, MIGRATION_DATABASE_URL: url });
  return { db: owner.db, url, end: () => owner.end() };
}
