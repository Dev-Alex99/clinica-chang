import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const APP_ROLE = "clinica_chang_app";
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

/** Lets the runtime log in as the least-privilege role created by the migrations. */
async function enableApplicationRole(pool) {
  const password = process.env.APP_DB_PASSWORD?.trim();
  if (!password) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query(`ALTER ROLE ${APP_ROLE} LOGIN PASSWORD ${client.escapeLiteral(password)}`);
    logInfo("Application database role is ready.");
  } finally {
    client.release();
  }
}

async function runMigrations() {
  // Schema changes need the owner; the running application uses the restricted DATABASE_URL.
  const databaseUrl = (process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL)?.trim();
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
    await enableApplicationRole(pool);
  } finally {
    await pool.end();
  }
}

runMigrations().catch((error) => {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  logError(`Migration failed:\n${detail}`);
  process.exit(1);
});
