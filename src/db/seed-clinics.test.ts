import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import * as schema from "@/db/schema";
import { clinics, rooms, users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { listUserClinics, resolveClinicActorProfile } from "@/lib/auth/clinic-membership";
import { listEncounters } from "@/lib/encounters/encounter-service";
import { dropDatabase, migrationDatabaseUrl } from "@/test/migration-database";
import { prepareTestDatabase } from "@/test/test-database";
import {
  DEMO_CLINIC_ADMIN_EMAIL,
  DEMO_CLINIC_ID,
  MULTI_CLINIC_USER_EMAIL,
  seedDemoClinics,
} from "./seed-clinics";
import { listTemplates } from "@/lib/templates/template-service";
import { CLINIC_CHANG_QUEUE_PATIENT, DEMO_CLINIC_QUEUE_PATIENT } from "./seed-demo-queues";
import { DEMO_TEMPLATES } from "./seed-templates";

/**
 * Runs on a database of its own: the seed writes fixed accounts and a doctor into clinic nº 1,
 * which the shared test database's older suites use for their own fixtures.
 */
describe("dev seed clinics", () => {
  let databaseUrl: string;
  let ownerPool: Pool;
  let appPool: Pool;

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "seed_clinics");
    await dropDatabase(databaseUrl);
    await prepareTestDatabase(databaseUrl);
    ownerPool = new Pool({ connectionString: databaseUrl, max: 2 });
    appPool = new Pool({
      connectionString: databaseUrl,
      max: 2,
      options: "-c role=clinica_chang_app",
    });
  }, 120_000);

  afterAll(async () => {
    await appPool.end();
    await ownerPool.end();
    await dropDatabase(databaseUrl);
  });

  it("leaves clinic nº 1 and a second demo clinic with the template, and one account working in both, on every run", async () => {
    const owner = drizzle(ownerPool, { schema });
    await seedDemoClinics(owner);
    await seedDemoClinics(owner);

    const all = await owner.select({ id: clinics.id, status: clinics.status }).from(clinics);
    expect(all.sort((left, right) => left.id.localeCompare(right.id))).toEqual([
      { id: LEGACY_CLINIC_ID, status: "ACTIVE" },
      { id: DEMO_CLINIC_ID, status: "ACTIVE" },
    ]);
    for (const clinicId of [LEGACY_CLINIC_ID, DEMO_CLINIC_ID]) {
      const clinicRooms = await owner
        .select({ code: rooms.code })
        .from(rooms)
        .where(eq(rooms.clinicId, clinicId));
      expect(clinicRooms).toHaveLength(4);
    }

    const [account] = await owner
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, MULTI_CLINIC_USER_EMAIL));
    const memberships = await listUserClinics(
      asPlatformDb(drizzle(appPool, { schema })),
      account?.id ?? "",
    );
    expect(memberships.map((membership) => membership.clinicId).sort()).toEqual([
      LEGACY_CLINIC_ID,
      DEMO_CLINIC_ID,
    ]);
  });

  it("gives the multi-clinic doctor one waiting patient in each clinic, seen only in that clinic", async () => {
    const owner = drizzle(ownerPool, { schema });
    const app = drizzle(appPool, { schema });
    await seedDemoClinics(owner);

    const [account] = await owner
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, MULTI_CLINIC_USER_EMAIL));
    const expected = [
      { clinicId: LEGACY_CLINIC_ID, patient: CLINIC_CHANG_QUEUE_PATIENT },
      { clinicId: DEMO_CLINIC_ID, patient: DEMO_CLINIC_QUEUE_PATIENT },
    ];
    for (const { clinicId, patient } of expected) {
      const profile = await resolveClinicActorProfile(app, account?.id ?? "", clinicId);
      if (profile === null) {
        throw new Error("The multi-clinic account is not a member of the clinic.");
      }
      const queue = await listEncounters(
        createTenantScope(clinicId, app),
        { ...profile, isActive: true },
        {
          mineOnly: true,
        },
      );
      expect(
        queue.map((item) => ({
          id: item.id,
          patient: item.patientDisplayName,
          status: item.status,
        })),
      ).toEqual([{ id: patient.encounterId, patient: patient.fullName, status: "WAITING" }]);
    }
  });

  it("makes the demo clinic's administrator a doctor there too, so a clinic B user can open encounters", async () => {
    const owner = drizzle(ownerPool, { schema });
    await seedDemoClinics(owner);

    const [admin] = await owner
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, DEMO_CLINIC_ADMIN_EMAIL));
    const profile = await resolveClinicActorProfile(
      drizzle(appPool, { schema }),
      admin?.id ?? "",
      DEMO_CLINIC_ID,
    );
    expect(profile?.roles.slice().sort()).toEqual(["ADMIN", "DOCTOR"]);
    expect(profile?.professionalId).not.toBeNull();
    const memberships = await listUserClinics(
      asPlatformDb(drizzle(appPool, { schema })),
      admin?.id ?? "",
    );
    expect(memberships.map((membership) => membership.clinicId)).toEqual([DEMO_CLINIC_ID]);
  });

  it("seeds the multi-clinic doctor's templates once per clinic, each valid under the typed content schema", async () => {
    const owner = drizzle(ownerPool, { schema });
    const app = drizzle(appPool, { schema });
    await seedDemoClinics(owner);

    const [account] = await owner
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, MULTI_CLINIC_USER_EMAIL));
    for (const clinicId of [LEGACY_CLINIC_ID, DEMO_CLINIC_ID]) {
      const profile = await resolveClinicActorProfile(app, account?.id ?? "", clinicId);
      if (profile === null) {
        throw new Error("The multi-clinic account is not a member of the clinic.");
      }
      const templates = await listTemplates(createTenantScope(clinicId, app), {
        ...profile,
        isActive: true,
      });
      expect(templates.map((template) => template.title).sort()).toEqual(
        DEMO_TEMPLATES.map((template) => template.title).sort(),
      );
      expect(templates.filter((template) => !template.compatible)).toEqual([]);
    }
  });
});
