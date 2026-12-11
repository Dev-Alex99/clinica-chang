import { randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { inject } from "vitest";
import { asPlatformDb } from "@/db";
import { OWNER_ROLE } from "@/test/database-owner";
import type { AppDatabase, PlatformDb } from "@/db";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import * as schema from "@/db/schema";
import {
  appointments,
  clinicalRecords,
  clinics,
  encounters,
  patientAllergies,
  patients,
  professionalSchedules,
  professionalSpecialties,
  professionals,
  psychologyRecords,
  rooms,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import type { ClinicStatus, CouncilType, RecordDomain, UserRole } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { setClinicStatus } from "@/lib/platform/clinic-operations";
import { ClinicProvisioningError, provisionClinic } from "@/lib/platform/clinic-provisioning";
import { buildValidCpf } from "./cpf";

const PREFIX_ATTEMPTS = 20;
const TEST_CLINIC_CNPJ = "11.444.777/0001-61";
const TEST_CLINIC_CNES = "1234567";
const DUMMY_PASSWORD_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** Handles on the worktree's test database: as schema owner (no RLS) and as the app role (RLS applies). */
export interface TestDatabases {
  /** Connects with `role=clinica_chang_owner`, like the operator CLI: BYPASSRLS, not a superuser. */
  readonly owner: PlatformDb;
  /** Connects with `role=clinica_chang_app`, like production, so Row-Level Security is real. */
  readonly app: PlatformDb;
  end(): Promise<void>;
}

export function openTestDatabases(): TestDatabases {
  const connectionString = inject("testDatabaseUrl");
  const ownerPool = new Pool({ connectionString, max: 2, options: `-c role=${OWNER_ROLE}` });
  const appPool = new Pool({ connectionString, max: 4, options: "-c role=clinica_chang_app" });
  return {
    owner: asPlatformDb(drizzle(ownerPool, { schema })),
    app: asPlatformDb(drizzle(appPool, { schema })),
    async end() {
      await appPool.end();
      await ownerPool.end();
    },
  };
}

/**
 * `pg` connection option that sets `app.clinic_id` for a whole session, so the schema owner's
 * INSERTs without a `clinic_id` default into `clinicId` instead of failing on NOT NULL. Only for
 * dedicated test pools: production sets the clinic per transaction (TenantScope).
 */
export function clinicSessionOptions(clinicId: ClinicId): string {
  return `-c app.clinic_id=${clinicId}`;
}

/** {@link clinicSessionOptions} of clinic nº 1, for older suites whose fixtures live there. */
export const LEGACY_CLINIC_SESSION_OPTIONS = clinicSessionOptions(LEGACY_CLINIC_ID);

/**
 * Schema-owner handle whose connections carry `app.clinic_id` for their whole session, so rows it
 * writes without a `clinic_id` default into `clinicId`. For fixtures written as the owner.
 */
export function openClinicOwnerDatabase(clinicId: ClinicId): {
  readonly db: PlatformDb;
  end(): Promise<void>;
} {
  const pool = new Pool({
    connectionString: inject("testDatabaseUrl"),
    max: 2,
    options: clinicSessionOptions(clinicId),
  });
  return { db: asPlatformDb(drizzle(pool, { schema })), end: () => pool.end() };
}

export interface ProfessionalFixture {
  readonly userId: string;
  readonly professionalId: string;
}

export interface EncounterGraph {
  readonly userId: string;
  readonly professionalId: string;
  readonly roomId: string;
  readonly specialtyId: string;
  readonly patientId: string;
  readonly appointmentId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string;
}

/** Builders that write through the clinic's scope as the app role, leaving `clinic_id` to its default. */
export interface TestClinicFixtures {
  user(options?: { readonly roles?: readonly UserRole[] }): Promise<string>;
  /**
   * Makes an existing account a member of this clinic: `roles` here and, with `councilType`, a
   * professional profile of its own in this clinic. Returns that profile's id (or `null`).
   */
  member(
    userId: string,
    options: {
      readonly roles: readonly UserRole[];
      readonly councilType?: Extract<CouncilType, "CRM" | "CRP">;
    },
  ): Promise<string | null>;
  room(): Promise<string>;
  specialty(options?: { readonly recordDomain?: RecordDomain }): Promise<string>;
  professional(options?: {
    readonly councilType?: Extract<CouncilType, "CRM" | "CRP">;
  }): Promise<ProfessionalFixture>;
  patient(): Promise<string>;
  encounter(params: {
    readonly patientId: string;
    readonly professionalId: string;
    readonly specialtyId: string;
    readonly roomId: string;
    readonly appointmentId?: string;
  }): Promise<string>;
  /** Signed psychology record, written inside the psychologist's own RLS scope. */
  psychologyRecord(params: {
    readonly psychologistId: string;
    readonly patientId: string;
    readonly encounterId: string;
  }): Promise<string>;
  auditEvent(params: { readonly patientId: string }): Promise<string>;
  /** One row in each of the core clinic tables: team, schedule, patient, agenda, queue and record. */
  encounterGraph(): Promise<EncounterGraph>;
}

export interface TestClinic {
  readonly clinicId: ClinicId;
  /** Scope on the app-role pool, so every query runs under the clinic's RLS. */
  readonly scope: TenantScope;
  readonly fixtures: TestClinicFixtures;
}

function uniqueSuffix(): string {
  return randomBytes(6).toString("hex");
}

function randomVerificationPrefix(): string {
  return Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join("");
}

/**
 * Picks 4-letter verification prefixes that no clinic of the worktree database held when it was
 * made, nor an earlier pick. Test clinics accumulate there, so a bare random prefix grows likelier
 * to be taken (backlog 8). For suites that provision clinics outside `createTestClinic`, which
 * retries on PREFIX_TAKEN itself: make one in `beforeAll` and call it for each clinic.
 */
export async function verificationPrefixPicker(owner: AppDatabase): Promise<() => string> {
  const taken = new Set(
    (await owner.select({ prefix: clinics.verificationPrefix }).from(clinics)).map(
      (row) => row.prefix,
    ),
  );
  return () => {
    for (let attempt = 0; attempt < PREFIX_ATTEMPTS; attempt += 1) {
      const prefix = randomVerificationPrefix();
      if (!taken.has(prefix)) {
        taken.add(prefix);
        return prefix;
      }
    }
    throw new Error("Could not find a free verification prefix for a test clinic.");
  };
}

/**
 * Provisions a clinic the way `clinic:create` does (shared `provisionClinic`), without the template
 * catalog or an ADMIN: suites build the fixtures they need.
 */
async function insertClinic(
  owner: AppDatabase,
  options: { readonly status?: ClinicStatus },
): Promise<ClinicId> {
  for (let attempt = 0; attempt < PREFIX_ATTEMPTS; attempt += 1) {
    const suffix = uniqueSuffix();
    try {
      const { clinicId } = await provisionClinic(owner, {
        slug: `test-${suffix}`,
        displayName: `Clínica Teste ${suffix}`,
        legalName: `Clínica Teste ${suffix} Ltda`,
        cnpj: TEST_CLINIC_CNPJ,
        cnes: TEST_CLINIC_CNES,
        verificationPrefix: randomVerificationPrefix(),
        seedTemplate: false,
        source: "test",
      });
      if (options.status === "SUSPENDED") {
        await setClinicStatus(owner, { clinic: clinicId, status: "SUSPENDED", source: "test" });
      }
      return clinicId;
    } catch (error: unknown) {
      // Test clinics accumulate in the worktree database, so a random prefix may already be taken.
      if (!(error instanceof ClinicProvisioningError && error.code === "PREFIX_TAKEN")) {
        throw error;
      }
    }
  }
  throw new Error("Could not find a free verification prefix for a test clinic.");
}

function buildFixtures(scope: TenantScope): TestClinicFixtures {
  async function insertUser(tx: TenantTx, roles: readonly UserRole[]): Promise<string> {
    const userId = generateUuidV7();
    await tx.insert(users).values({
      id: userId,
      email: `tenant.${uniqueSuffix()}@clinicachang.local`,
      passwordHash: DUMMY_PASSWORD_HASH,
      fullName: "Profissional de Teste",
    });
    for (const role of roles) {
      await tx.insert(userRoles).values({ userId, role });
    }
    return userId;
  }

  async function insertProfessional(
    tx: TenantTx,
    councilType: Extract<CouncilType, "CRM" | "CRP">,
  ): Promise<ProfessionalFixture> {
    const userId = await insertUser(tx, [councilType === "CRP" ? "PSYCHOLOGIST" : "DOCTOR"]);
    return { userId, professionalId: await insertProfessionalProfile(tx, userId, councilType) };
  }

  async function insertProfessionalProfile(
    tx: TenantTx,
    userId: string,
    councilType: Extract<CouncilType, "CRM" | "CRP">,
  ): Promise<string> {
    const professionalId = generateUuidV7();
    await tx.insert(professionals).values({
      id: professionalId,
      userId,
      councilType,
      councilNumber: `T${uniqueSuffix()}`.slice(0, 20),
      cboCode: councilType === "CRP" ? "251510" : "225125",
      signatureTitlePt: councilType === "CRP" ? "Psicóloga" : "Médico",
    });
    return professionalId;
  }

  async function insertRoom(tx: TenantTx): Promise<string> {
    const id = generateUuidV7();
    await tx.insert(rooms).values({ id, code: `T${uniqueSuffix()}`, namePt: "Sala de Teste" });
    return id;
  }

  async function insertSpecialty(tx: TenantTx, recordDomain: RecordDomain): Promise<string> {
    const id = generateUuidV7();
    await tx.insert(specialties).values({
      id,
      code: `T_${uniqueSuffix()}`,
      namePt: "Especialidade de Teste",
      recordDomain,
      payloadSchemaKey: recordDomain === "PSYCHOLOGY" ? "psychology_v1" : "general_medicine_v1",
    });
    return id;
  }

  async function insertPatient(tx: TenantTx, createdBy: string): Promise<string> {
    const id = generateUuidV7();
    await tx.insert(patients).values({
      id,
      cpf: buildValidCpf(randomInt(100_000_000, 999_999_999)),
      fullName: "Paciente de Teste",
      birthDate: "1990-01-01",
      biologicalSex: "FEMALE",
      phone: "73999990000",
      createdBy,
    });
    return id;
  }

  async function insertEncounter(
    tx: TenantTx,
    params: Parameters<TestClinicFixtures["encounter"]>[0],
    checkedInBy: string,
  ): Promise<string> {
    const id = generateUuidV7();
    await tx.insert(encounters).values({
      id,
      appointmentId: params.appointmentId ?? null,
      patientId: params.patientId,
      professionalId: params.professionalId,
      specialtyId: params.specialtyId,
      roomId: params.roomId,
      queueNumber: `T${randomInt(1000)}`,
      checkedInBy,
    });
    return id;
  }

  async function anyUser(tx: TenantTx): Promise<string> {
    return insertUser(tx, ["SECRETARY"]);
  }

  return {
    user: (options) => scope.run((tx) => insertUser(tx, options?.roles ?? ["SECRETARY"])),
    member: (userId, options) =>
      scope.run(async (tx) => {
        for (const role of options.roles) {
          await tx.insert(userRoles).values({ userId, role });
        }
        return options.councilType === undefined
          ? null
          : insertProfessionalProfile(tx, userId, options.councilType);
      }),
    room: () => scope.run(insertRoom),
    specialty: (options) =>
      scope.run((tx) => insertSpecialty(tx, options?.recordDomain ?? "MEDICAL")),
    professional: (options) =>
      scope.run((tx) => insertProfessional(tx, options?.councilType ?? "CRM")),
    patient: () => scope.run(async (tx) => insertPatient(tx, await anyUser(tx))),
    encounter: (params) => scope.run(async (tx) => insertEncounter(tx, params, await anyUser(tx))),
    psychologyRecord: (params) =>
      scope.run(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.psychologist_id', ${params.psychologistId}, true)`,
        );
        const id = generateUuidV7();
        await tx.insert(psychologyRecords).values({
          id,
          encounterId: params.encounterId,
          patientId: params.patientId,
          psychologistId: params.psychologistId,
          encryptedPayload: randomBytes(32),
          encryptionIv: randomBytes(12),
          encryptionAuthTag: randomBytes(16),
          encryptionKeyId: "test-key",
          status: "SIGNED",
          signedAt: new Date(),
          contentHash: randomBytes(32).toString("hex"),
        });
        return id;
      }),
    auditEvent: (params) =>
      scope.run(async (tx) => {
        const event = await recordAuditEvent(tx, {
          action: "PATIENT_VIEWED",
          resourceType: "patient",
          resourceId: params.patientId,
          patientId: params.patientId,
        });
        return event.id;
      }),
    encounterGraph: () =>
      scope.run(async (tx) => {
        const doctor = await insertProfessional(tx, "CRM");
        const roomId = await insertRoom(tx);
        const specialtyId = await insertSpecialty(tx, "MEDICAL");
        await tx
          .insert(professionalSpecialties)
          .values({ professionalId: doctor.professionalId, specialtyId, isPrimary: true });
        await tx.insert(professionalSchedules).values({
          professionalId: doctor.professionalId,
          specialtyId,
          roomId,
          dayOfWeek: 1,
          startTime: "08:00",
          endTime: "12:00",
          // The column defaults to the server's CURRENT_DATE, a day ahead of Bahia late in the evening.
          validFrom: "2020-01-01",
        });
        const patientId = await insertPatient(tx, doctor.userId);
        await tx.insert(patientAllergies).values({
          patientId,
          category: "MEDICATION",
          substance: "Dipirona",
          severity: "MODERATE",
          recordedBy: doctor.professionalId,
        });
        const appointmentId = generateUuidV7();
        const start = new Date();
        await tx.insert(appointments).values({
          id: appointmentId,
          patientId,
          professionalId: doctor.professionalId,
          specialtyId,
          roomId,
          scheduledStart: start,
          scheduledEnd: new Date(start.getTime() + 30 * 60_000),
          createdBy: doctor.userId,
        });
        const encounterId = await insertEncounter(
          tx,
          { patientId, professionalId: doctor.professionalId, specialtyId, roomId, appointmentId },
          doctor.userId,
        );
        const clinicalRecordId = generateUuidV7();
        await tx.insert(clinicalRecords).values({
          id: clinicalRecordId,
          encounterId,
          patientId,
          professionalId: doctor.professionalId,
          specialtyId,
          schemaVersion: "general_medicine_v1",
        });
        return {
          userId: doctor.userId,
          professionalId: doctor.professionalId,
          roomId,
          specialtyId,
          patientId,
          appointmentId,
          encounterId,
          clinicalRecordId,
        };
      }),
  };
}

/**
 * Scope of clinic nº 1 on `database`, for older suites whose owner pool writes its fixtures into
 * clinic nº 1 (`clinicSessionOptions(LEGACY_CLINIC_ID)`). New suites use createTestClinic.
 */
export function legacyClinicScope(database: AppDatabase): TenantScope {
  return createTenantScope(LEGACY_CLINIC_ID, database);
}

/**
 * Creates a clinic with a random id (as schema owner, through `provisionClinic`) and returns its
 * scope on the app-role pool. Each test file creates its own clinics, so files stay isolated from
 * each other even though they share the worktree database.
 */
export async function createTestClinic(
  databases: TestDatabases,
  options: { readonly status?: ClinicStatus } = {},
): Promise<TestClinic> {
  const clinicId = await insertClinic(databases.owner, options);
  const scope = createTenantScope(clinicId, databases.app);
  return { clinicId, scope, fixtures: buildFixtures(scope) };
}
