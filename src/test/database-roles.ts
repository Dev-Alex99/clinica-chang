/** The same database, acting as `role` after connecting (like the E2E and dev app role URL). */
export function withSessionRole(databaseUrl: string, role: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c role=${role}`);
  return url.toString();
}
