import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client } from "pg";

interface AppliedMigration {
  hash: string;
  createdAt: number;
}

/** Migrations recorded in `drizzle.__drizzle_migrations`, in the order they were applied. */
async function appliedMigrations(databaseUrl: string): Promise<AppliedMigration[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const table = await client.query<{ present: boolean }>(
      "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present",
    );
    if (table.rows[0]?.present !== true) {
      return [];
    }
    const rows = await client.query<{ hash: string; created_at: string | null }>(
      "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id",
    );
    return rows.rows.map((row) => ({ hash: row.hash, createdAt: Number(row.created_at) }));
  } finally {
    await client.end();
  }
}

/**
 * True when every migration applied to the database matches the journal entry at the same
 * position (same SQL hash and timestamp), so migrating only has to append the rest of the
 * journal. False when the history diverged, for example after a migration was renumbered.
 */
export async function isMigrationHistoryPrefix(
  databaseUrl: string,
  migrationsFolder: string,
): Promise<boolean> {
  const journal = readMigrationFiles({ migrationsFolder });
  const applied = await appliedMigrations(databaseUrl);
  return (
    applied.length <= journal.length &&
    applied.every((migration, index) => {
      const entry = journal[index];
      return (
        entry !== undefined &&
        entry.hash === migration.hash &&
        entry.folderMillis === migration.createdAt
      );
    })
  );
}
