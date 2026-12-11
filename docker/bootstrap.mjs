import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Clinic nº 1's template catalog and first administrator come from the shared provisioning module
 * (src/lib/platform, spec 02 D15), bundled by `pnpm build:cli` next to this script.
 */
const CLINIC_BOOTSTRAP_BUNDLE = join(HERE, "clinic-bootstrap.cjs");

const CATALOG_PATH = join(HERE, "cid-ciap-catalog.json");

function loadCidCiapCatalog() {
  const raw = readFileSync(CATALOG_PATH, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.cid10) || !Array.isArray(parsed.ciap2)) {
    throw new Error(`Invalid CID-10 / CIAP-2 catalog structure in ${CATALOG_PATH}`);
  }
  return parsed;
}

function logInfo(message) {
  process.stdout.write(`[bootstrap] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[bootstrap] ${message}\n`);
}

/** Global CID-10 / CIAP-2 catalogs (no clinic). */
async function ensureGlobalCatalogs(client) {
  const { cid10, ciap2 } = loadCidCiapCatalog();

  if (cid10.length > 0) {
    const cidInsertRes = await client.query(
      `INSERT INTO cid10_codes (code, description_pt, category, is_active)
       SELECT code, description_pt, category, TRUE
       FROM UNNEST($1::varchar[], $2::text[], $3::varchar[]) AS t(code, description_pt, category)
       ON CONFLICT (code) DO NOTHING`,
      [
        cid10.map((item) => item.code),
        cid10.map((item) => item.descriptionPt),
        cid10.map((item) => item.category ?? item.code.slice(0, 3)),
      ],
    );
    logInfo(
      `Synced CID-10 catalog: ${cidInsertRes.rowCount ?? 0} new codes inserted (${cid10.length} in catalog).`,
    );
  }

  if (ciap2.length > 0) {
    const ciapInsertRes = await client.query(
      `INSERT INTO ciap2_codes (code, description_pt, chapter, component, is_active)
       SELECT code, description_pt, chapter, component, TRUE
       FROM UNNEST($1::varchar[], $2::text[], $3::char(1)[], $4::smallint[]) AS t(code, description_pt, chapter, component)
       ON CONFLICT (code) DO NOTHING`,
      [
        ciap2.map((item) => item.code),
        ciap2.map((item) => item.descriptionPt),
        ciap2.map((item) => item.chapter),
        ciap2.map((item) => item.component),
      ],
    );
    logInfo(
      `Synced CIAP-2 catalog: ${ciapInsertRes.rowCount ?? 0} new codes inserted (${ciap2.length} in catalog).`,
    );
  }
}

/** Global observation codes (spec 04): `observations.code` references them, so they load first. */
async function syncObservationCodes(databaseUrl) {
  const bundle = await import(pathToFileURL(CLINIC_BOOTSTRAP_BUNDLE).href);
  await bundle.default.syncObservationCodesFromEnv(
    { ...process.env, MIGRATION_DATABASE_URL: databaseUrl },
    logInfo,
  );
}

async function bootstrapClinicOne(databaseUrl) {
  const bundle = await import(pathToFileURL(CLINIC_BOOTSTRAP_BUNDLE).href);
  await bundle.default.bootstrapClinicOneFromEnv(
    { ...process.env, MIGRATION_DATABASE_URL: databaseUrl },
    logInfo,
  );
}

async function runBootstrap() {
  const databaseUrl = (process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL)?.trim();
  if (!databaseUrl) {
    logError("DATABASE_URL is not set. Aborting bootstrap.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
  });

  const client = await pool.connect();
  try {
    await ensureGlobalCatalogs(client);
  } finally {
    client.release();
    await pool.end();
  }
  await syncObservationCodes(databaseUrl);
  await bootstrapClinicOne(databaseUrl);
  logInfo("Production bootstrap completed.");
}

runBootstrap().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  logError(`Bootstrap failed: ${detail}`);
  process.exit(1);
});
