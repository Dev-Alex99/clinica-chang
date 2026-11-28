import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getServerEnv } from "@/lib/env";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: AppDatabase | null = null;

export function getDbPool(): Pool {
  if (poolInstance === null) {
    const env = getServerEnv();
    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
    });
  }

  return poolInstance;
}

export function getDb(): AppDatabase {
  if (dbInstance === null) {
    dbInstance = drizzle(getDbPool(), { schema });
  }

  return dbInstance;
}

export async function closeDbPool(): Promise<void> {
  if (poolInstance !== null) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
