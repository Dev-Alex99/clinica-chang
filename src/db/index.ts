import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { getServerEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAppPool } from "./app-pool";
import { parseRuntimeRole, RUNTIME_ROLE_QUERY, type RuntimeRole } from "./runtime-role";
import { getRuntimeRolePoolGate } from "./runtime-role-gate";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

export type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

/**
 * Brand of the handles without a clinic (spec 02, D4). The symbol is not exported, so only this
 * module mints it: no other code can forge a platform handle from a raw drizzle one, nor pass a
 * `TenantTx` (which lacks the brand) where platform code expects a `PlatformTx`.
 */
const PLATFORM: unique symbol = Symbol("platform-handle");

interface PlatformBrand {
  readonly [PLATFORM]: true;
}

/** The pool without any clinic: under strict RLS it sees no row of a clinic table. */
export type PlatformDb = AppDatabase & PlatformBrand;

/**
 * A platform handle or one of its transactions. Identity (users, sessions), platform audit events
 * and operator commands use it; clinic code takes a `TenantTx` instead.
 */
export type PlatformTx = PlatformDb | (AppTransaction & PlatformBrand);

let poolInstance: Pool | null = null;
let dbInstance: PlatformDb | null = null;

function getDbPool(): Pool {
  if (poolInstance === null) {
    const env = getServerEnv();
    // Survives an event-loop stall longer than the connection timeout (ticket 10/01), and enforces
    // deferred runtime-role verification when PostgreSQL was down at start-up (ticket 08).
    poolInstance = createAppPool(
      {
        connectionString: env.DATABASE_URL,
        max: env.DATABASE_POOL_MAX,
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 30_000,
        statement_timeout: 30_000,
        idle_in_transaction_session_timeout: 30_000,
      },
      { runtimeRoleGate: getRuntimeRolePoolGate() },
    );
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
export function getPlatformDb(): PlatformDb {
  if (dbInstance === null) {
    dbInstance = asPlatformDb(drizzle(getDbPool(), { schema }));
  }

  return dbInstance;
}

/**
 * Marks a handle opened outside this module as a platform handle: the operator CLI's owner
 * connection and test pools. Like `getPlatformDb`, only the modules the lint
 * `clinica/no-raw-db-import` allows may import it.
 */
export function asPlatformDb(database: AppDatabase): PlatformDb {
  return Object.assign(database, { [PLATFORM]: true as const });
}

/** Runs `operation` in one transaction of a platform handle; the transaction keeps the brand. */
export function platformTransaction<T>(
  database: PlatformDb,
  operation: (tx: PlatformTx) => Promise<T>,
): Promise<T> {
  return database.transaction((tx) => operation(Object.assign(tx, { [PLATFORM]: true as const })));
}

/**
 * The role a platform handle's queries run as, for `/api/health` (spec 02, ticket 16). Defaults to
 * the server's own pool, so the check judges exactly the connection that serves clinic data.
 */
export async function readPlatformRuntimeRole(
  database: PlatformTx = getPlatformDb(),
): Promise<RuntimeRole> {
  const result = await database.execute(sql.raw(RUNTIME_ROLE_QUERY));
  return parseRuntimeRole(result.rows);
}

export async function closeDbPool(): Promise<void> {
  if (poolInstance !== null) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
