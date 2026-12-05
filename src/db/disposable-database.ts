const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True only for local databases that are safe to fill with demo or test data. */
export function isDisposableDatabaseUrl(databaseUrl: string): boolean {
  const url = new URL(databaseUrl);
  return LOCAL_HOSTS.has(url.hostname) && /_(dev|test)$/.test(url.pathname);
}
