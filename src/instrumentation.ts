/**
 * Fail fast at server start: a missing database URL or psychology key must stop the
 * deployment instead of surfacing at the first patient record.
 */
export async function register(): Promise<void> {
  // The positive runtime check lets the bundler drop Node-only code from the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionEnvironment } = await import("./instrumentation-node");
    assertProductionEnvironment();
  }
}
