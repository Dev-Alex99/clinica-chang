import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getServerEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { readRuntimeRole, type RuntimeRole } from "./runtime-role";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: AppDatabase | null = null;

function getDbPool(): Pool {
  if (poolInstance === null) {
    const env = getServerEnv();
    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 30_000,
    });
    // Without a listener, a dropped idle connection (DB restart) would crash the process.
    poolInstance.on("error", (error: Error) => {
      logger.error("Idle PostgreSQL pool client error", { errorName: error.name });
    });
  }

  return poolInstance;
}

/**
 * The platform handle: the pool without any clinic. Only the identity module, health, the token
 * locators, the seed and tests may import it (lint `clinica/no-raw-db-import`). Under strict RLS it
 * sees no row of a clinic table; clinic data is reached through a TenantScope (spec 02, D4).
 */
export function getPlatformDb(): AppDatabase {
  if (dbInstance === null) {
    dbInstance = drizzle(getDbPool(), { schema });
  }

  return dbInstance;
}

/** The role the server's pool runs as, for `/api/health` (spec 02, ticket 16). */
export function readPlatformRuntimeRole(): Promise<RuntimeRole> {
  return readRuntimeRole(getDbPool());
}

export async function closeDbPool(): Promise<void> {
  if (poolInstance !== null) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
