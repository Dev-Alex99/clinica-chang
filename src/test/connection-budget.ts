/**
 * One `pnpm test` peaks at about 25 PostgreSQL connections (measured on 2026-12-11 with 14 CPUs:
 * one Vitest worker per CPU, each with its suites' pools), and an E2E run adds its server's pool
 * (`DATABASE_POOL_MAX=4`), the seed and the Playwright fixtures. Six worktrees at once need about
 * 150; PostgreSQL's default `max_connections` of 100 answers the rest with 53300 "too many
 * clients". `docker-compose.yml` starts the local server with this value (env/03).
 */
export const PARALLEL_WORKTREES_MAX_CONNECTIONS = 300;

/** A one-line warning when the server cannot hold six worktrees' runs, else `null`. */
export function connectionBudgetWarning(maxConnections: number): string | null {
  if (maxConnections >= PARALLEL_WORKTREES_MAX_CONNECTIONS) {
    return null;
  }
  return (
    `PostgreSQL max_connections is ${String(maxConnections)}; parallel worktrees need ` +
    `${String(PARALLEL_WORKTREES_MAX_CONNECTIONS)}. Recreate the local server with ` +
    "`docker compose up -d postgres` (docker-compose.yml sets it), or run fewer worktrees at once."
  );
}
