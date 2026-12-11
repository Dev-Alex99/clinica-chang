/**
 * Fail fast at server start: a missing database URL or psychology key, or a database role that
 * bypasses Row-Level Security, must stop the deployment instead of surfacing at the first
 * patient record or as a leak between clinics.
 */
export async function register(): Promise<void> {
  // The positive runtime check lets the bundler drop Node-only code from the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionEnvironment, assertRestrictedDatabaseRole } =
      await import("./instrumentation-node");
    assertProductionEnvironment();
    await assertRestrictedDatabaseRole();
  }
}
