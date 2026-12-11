import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { z } from "zod";
import { asPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import * as schema from "@/db/schema";

const ownerUrlSchema = z.string().trim().min(1);

/** Raised when the operator runs a command without the owner's credentials; names no value. */
export class MissingOwnerCredentialsError extends Error {
  constructor() {
    super(
      "MIGRATION_DATABASE_URL is not set. Clinic operations run with the schema owner's credentials, " +
        "which the web server never holds: run them inside the app container or export the variable.",
    );
    this.name = "MissingOwnerCredentialsError";
  }
}

/**
 * The schema owner's handle (`MIGRATION_DATABASE_URL`, a role that bypasses RLS) for operator
 * commands. The entrypoint removes the variable from the web server's environment, but
 * `docker exec` sessions in the container still receive it.
 */
export function openOwnerDatabase(env: NodeJS.ProcessEnv): {
  readonly db: PlatformDb;
  end(): Promise<void>;
} {
  const parsed = ownerUrlSchema.safeParse(env.MIGRATION_DATABASE_URL);
  if (!parsed.success) {
    throw new MissingOwnerCredentialsError();
  }
  const pool = new Pool({ connectionString: parsed.data, max: 2 });
  return { db: asPlatformDb(drizzle(pool, { schema })), end: () => pool.end() };
}
