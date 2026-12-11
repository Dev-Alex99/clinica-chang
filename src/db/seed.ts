import { seedClinicTemplate } from "../lib/platform/clinic-template";
import { LEGACY_CLINIC_ID } from "./clinic-id";
import { isDisposableDatabaseUrl } from "./disposable-database";
import type { AppDatabase } from "./index";
import { resolve } from "node:path";
import { CID_CIAP_CATALOG_PATH, loadCidCiapCatalog } from "../lib/catalogs/cid-ciap-catalog-file";
import { syncReferenceCatalogs } from "./seed-catalogs";
import { seedDemoClinics } from "./seed-clinics";
import { syncObservationCodes } from "./seed-observation-codes";
import { syncPayloadSchemas } from "./seed-payload-schemas";
import { openSeedOwnerDatabase } from "./seed-database";
import { getBahiaDateString, resolveDemoActors } from "./seed-demo-ids";
import { seedDemoPatients } from "./seed-demo-patients";
import { seedDemoRecords } from "./seed-demo-records";
import { seedDemoSpecialties } from "./seed-demo-specialties";
import { reportSeedCounts, seedDemoWorkingHours } from "./seed-demo-support";
import { seedDemoVisits } from "./seed-demo-visits";
import { seedDevStaff } from "./seed-staff";
import { seedDoctorFavorite } from "./seed-templates";
import type { DevDemoContext } from "./seed-staff";
import { createTenantScope } from "./tenant-scope";
import type { TenantTx } from "./tenant-scope";

/** Realistic Bahian demo data of clinic nº 1, in dependency order. */
async function seedDevDemoData(db: TenantTx, ctx: DevDemoContext): Promise<void> {
  const actors = resolveDemoActors(ctx);
  await seedDemoWorkingHours(db, [
    actors.drCarlosProfId,
    actors.draMarianaProfId,
    actors.draBeatrizProfId,
  ]);
  await seedDoctorFavorite(db, actors.draMarianaProfId);

  // 1–3. Patients, allergies and conditions
  await seedDemoPatients(db, actors);

  // 4–5. Appointments and encounters (today in America/Bahia + 2 historical completed visits)
  const dates = {
    todayBa: getBahiaDateString(0),
    hist14DaysAgoBa: getBahiaDateString(-14),
    hist7DaysAgoBa: getBahiaDateString(-7),
  };
  await seedDemoVisits(db, actors, dates);

  // 6–10. Signed records, addendum, prescription, psychology record and audit logs
  await seedDemoRecords(db, actors, dates);
}

/**
 * Demo data creates accounts with passwords published in this repository and signed
 * records that cannot be deleted, so it may only target a local `_dev`/`_test` database.
 */
function assertDisposableDatabase(databaseUrl: string | undefined): void {
  if (databaseUrl === undefined || !isDisposableDatabaseUrl(databaseUrl)) {
    throw new Error(
      "Refusing to seed demo data: the seed's database URL must point to a local database ending in _dev or _test.",
    );
  }
}

async function seed(owner: AppDatabase, ownerUrl: string): Promise<void> {
  // Clinic nº 1's catalog, staff and demo data are written inside its scope: clinic tables
  // have no default clinic (spec 02, contract). Global catalogs and accounts ride along.
  await createTenantScope(LEGACY_CLINIC_ID, owner).run(async (db) => {
    // 0. The clinical form keys the specialties below reference (env/03)
    await syncPayloadSchemas(db);

    // 1–2. Template specialties and rooms, shared with clinic:create (spec 02, D15)
    await seedClinicTemplate(db);

    // 3. CID-10 & CIAP-2 Reference Catalogs
    await syncReferenceCatalogs(
      db,
      loadCidCiapCatalog(resolve(process.cwd(), CID_CIAP_CATALOG_PATH)),
    );
    await syncObservationCodes(db);

    // 4. Dev-only sample clinic staff & realistic Bahian demo data (strictly skipped in production)
    const isProduction = process.env.NODE_ENV === "production";
    if (!isProduction) {
      assertDisposableDatabase(ownerUrl);
      await seedDemoSpecialties(db);
      await seedDevDemoData(db, await seedDevStaff(db));
    }
  });

  if (process.env.NODE_ENV !== "production") {
    // A second clinic and an account working in both, to try multi-tenancy locally.
    await seedDemoClinics(owner);
  }
  await reportSeedCounts(owner);
}

/** Seeds as the schema owner (`MIGRATION_DATABASE_URL`): the app's role cannot create clinics. */
async function main(): Promise<void> {
  const owner = openSeedOwnerDatabase();
  try {
    await seed(owner.db, owner.url);
  } finally {
    await owner.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown seed error";
  process.stderr.write(`Seed failed: ${message}\n`);
  process.exitCode = 1;
});
