import { parse } from "pg-connection-string";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Host and database a connection URL really reaches, read the way `pg` reads it. */
export function connectionTarget(databaseUrl: string): {
  host: string | null;
  database: string | null;
} {
  const { host, database } = parse(databaseUrl);
  return { host, database: database ?? null };
}

/**
 * True only for local databases that are safe to fill with demo or test data.
 *
 * `?host=` and `?port=` query parameters override the host in the URL authority, an empty host
 * makes `pg` fall back to `PGHOST`, and a host starting with `/` is a local Unix socket directory.
 */
export function isDisposableDatabaseUrl(databaseUrl: string): boolean {
  let target: ReturnType<typeof connectionTarget>;
  try {
    target = connectionTarget(databaseUrl);
  } catch {
    return false;
  }
  const { host, database } = target;
  const isLocal = host !== null && (LOCAL_HOSTS.has(host) || host.startsWith("/"));
  return isLocal && database !== null && /_(dev|test)$/.test(database);
}
