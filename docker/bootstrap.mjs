import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The global catalog sync and clinic nº 1's template catalog and first administrator come from the
 * shared modules (src/db/seed-catalogs, src/lib/platform, spec 02 D15), bundled by `pnpm build:cli`
 * next to this script.
 */
const CLINIC_BOOTSTRAP_BUNDLE = join(HERE, "clinic-bootstrap.cjs");

const CATALOG_PATH = join(HERE, "cid-ciap-catalog.json");

function logInfo(message) {
  process.stdout.write(`[bootstrap] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[bootstrap] ${message}\n`);
}

async function runBootstrap() {
  const databaseUrl = (process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL)?.trim();
  if (!databaseUrl) {
    logError("DATABASE_URL is not set. Aborting bootstrap.");
    process.exit(1);
  }

  const bundle = await import(pathToFileURL(CLINIC_BOOTSTRAP_BUNDLE).href);
  const env = { ...process.env, MIGRATION_DATABASE_URL: databaseUrl };
  // Global CID-10 / CIAP-2 catalogs (no clinic): upserted, never deleted (spec 04, D9).
  await bundle.default.syncReferenceCatalogsFromEnv(env, CATALOG_PATH, logInfo);
  // Global observation codes (spec 04, D2): `observations.code` references them.
  await bundle.default.syncObservationCodesFromEnv(env, logInfo);
  // Global clinical form keys (env/03): `specialties.payload_schema_key` references them.
  await bundle.default.syncPayloadSchemasFromEnv(env, logInfo);
  await bundle.default.bootstrapClinicOneFromEnv(env, logInfo);
  logInfo("Production bootstrap completed.");
}

runBootstrap().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  logError(`Bootstrap failed: ${detail}`);
  process.exit(1);
});
