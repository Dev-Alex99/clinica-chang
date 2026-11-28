import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const MAX_ATTEMPTS = 10;
const RETRY_DELAY_MS = 2000;

function logInfo(message) {
  process.stdout.write(`[migrate] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[migrate] ${message}\n`);
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function runMigrations() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    logError("DATABASE_URL is not set. Aborting migrations.");
    process.exit(1);
  }

  const migrationsFolder = resolve(process.cwd(), "drizzle");
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
  });

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        await pool.query("SELECT 1");
        break;
      } catch (error) {
        if (attempt === MAX_ATTEMPTS) {
          throw error;
        }
        logInfo(
          `Database not ready (attempt ${attempt}/${MAX_ATTEMPTS}), retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await sleep(RETRY_DELAY_MS);
      }
    }

    logInfo(`Applying Drizzle migrations from ${migrationsFolder}...`);
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });
    logInfo("Database migrations applied successfully.");
  } finally {
    await pool.end();
  }
}

runMigrations().catch((error) => {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  logError(`Migration failed:\n${detail}`);
  process.exit(1);
});
