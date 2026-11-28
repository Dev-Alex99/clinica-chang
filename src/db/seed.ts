import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";
import { closeDbPool, getDb } from "./index";
import {
  ciap2Codes,
  cid10Codes,
  professionalSpecialties,
  professionals,
  rooms,
  specialties,
  userRoles,
  users,
} from "./schema";
import type { CouncilType, RecordDomain, RoomType, UserRole } from "./schema";

/**
 * Loads missing environment variables from a local `.env` file when running standalone via `tsx`.
 */
function loadLocalEnvIfNeeded(): void {
  if (process.env.DATABASE_URL !== undefined) {
    return;
  }

  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

interface SpecialtySeed {
  readonly code: string;
  readonly namePt: string;
  readonly recordDomain: RecordDomain;
  readonly payloadSchemaKey: string;
  readonly defaultDurationMin: number;
}

const SPECIALTY_SEEDS: readonly SpecialtySeed[] = [
  {
    code: "GENERAL_MEDICINE",
    namePt: "Clínica Geral",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "general_medicine_v1",
    defaultDurationMin: 30,
  },
  {
    code: "PSYCHOLOGY",
    namePt: "Psicologia",
    recordDomain: "PSYCHOLOGY",
    payloadSchemaKey: "psychology_v1",
    defaultDurationMin: 50,
  },
  {
    code: "ALLERGY_IMMUNOLOGY",
    namePt: "Alergologia e Imunologia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "allergy_immunology_v1",
    defaultDurationMin: 40,
  },
  {
    code: "ULTRASOUND",
    namePt: "Ultrassonografia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "ultrasound_v1",
    defaultDurationMin: 30,
  },
];

interface RoomSeed {
  readonly code: string;
  readonly namePt: string;
  readonly roomType: RoomType;
}

const ROOM_SEEDS: readonly RoomSeed[] = [
  { code: "CONS-01", namePt: "Consultório 1", roomType: "GENERAL" },
  { code: "CONS-02", namePt: "Consultório 2", roomType: "GENERAL" },
  { code: "PSI-01", namePt: "Consultório 3 - Psicologia", roomType: "PSYCHOLOGY" },
  { code: "USG-01", namePt: "Sala de Ultrassom", roomType: "ULTRASOUND" },
];

interface Cid10Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly category: string;
}

const CID10_SEEDS: readonly Cid10Seed[] = [
  // Primary Care (Bahia)
  { code: "I10", descriptionPt: "Hipertensão essencial (primária)", category: "I10" },
  { code: "E11.9", descriptionPt: "Diabetes mellitus não-insulino-dependente - sem complicações", category: "E11" },
  { code: "E78.5", descriptionPt: "Hiperlipidemia não especificada", category: "E78" },
  { code: "J06.9", descriptionPt: "Infecção aguda das vias aéreas superiores não especificada", category: "J06" },
  { code: "A90", descriptionPt: "Dengue (dengue clássico)", category: "A90" },
  { code: "A92.0", descriptionPt: "Febre de Chikungunya", category: "A92" },
  { code: "N39.0", descriptionPt: "Infecção do trato urinário de localização não especificada", category: "N39" },
  { code: "K29.7", descriptionPt: "Gastrite não especificada", category: "K29" },
  { code: "M54.5", descriptionPt: "Dor lombar baixa", category: "M54" },
  { code: "R51", descriptionPt: "Cefaleia", category: "R51" },
  { code: "Z00.0", descriptionPt: "Exame médico geral", category: "Z00" },
  // Allergy & Immunology
  { code: "J30.4", descriptionPt: "Rinite alérgica não especificada", category: "J30" },
  { code: "J45.0", descriptionPt: "Asma predominantemente alérgica", category: "J45" },
  { code: "L20.9", descriptionPt: "Dermatite atópica não especificada", category: "L20" },
  { code: "L50.0", descriptionPt: "Urticária alérgica", category: "L50" },
  { code: "T78.2", descriptionPt: "Choque anafilático não especificado", category: "T78" },
  { code: "T78.4", descriptionPt: "Alergia não especificada", category: "T78" },
  { code: "H10.1", descriptionPt: "Conjuntivite aguda atópica", category: "H10" },
  // Psychology
  { code: "F41.1", descriptionPt: "Ansiedade generalizada", category: "F41" },
  { code: "F32.1", descriptionPt: "Episódio depressivo moderado", category: "F32" },
  { code: "F43.2", descriptionPt: "Transtornos de adaptação", category: "F43" },
  { code: "F51.0", descriptionPt: "Insônia não-orgânica", category: "F51" },
  { code: "Z73.0", descriptionPt: "Esgotamento (Burnout)", category: "Z73" },
  // Ultrasound & Diagnostics
  { code: "K76.0", descriptionPt: "Degeneração gordurosa do fígado (esteatose hepática)", category: "K76" },
  { code: "K80.2", descriptionPt: "Calculose da vesícula biliar sem colecistite", category: "K80" },
  { code: "N20.0", descriptionPt: "Calculose do rim", category: "N20" },
  { code: "E04.1", descriptionPt: "Nódulo tireoidiano único não-tóxico", category: "E04" },
  { code: "R10.4", descriptionPt: "Outras dores abdominais e as não especificadas", category: "R10" },
  { code: "Z34.9", descriptionPt: "Supervisão de gravidez normal não especificada", category: "Z34" },
];

interface Ciap2Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly chapter: string;
  readonly component: number;
}

const CIAP2_SEEDS: readonly Ciap2Seed[] = [
  // Primary Care
  { code: "K86", descriptionPt: "Hipertensão sem complicações", chapter: "K", component: 7 },
  { code: "T90", descriptionPt: "Diabetes não-insulino-dependente", chapter: "T", component: 7 },
  { code: "R74", descriptionPt: "Infecção aguda do aparelho respiratório superior", chapter: "R", component: 7 },
  { code: "A77", descriptionPt: "Outras doenças virais (inclui dengue/arboviroses)", chapter: "A", component: 7 },
  { code: "U71", descriptionPt: "Cistite / outra infecção urinária", chapter: "U", component: 7 },
  { code: "D02", descriptionPt: "Dor de estômago / epigástrica", chapter: "D", component: 1 },
  { code: "L03", descriptionPt: "Sinais/sintomas da região lombar", chapter: "L", component: 1 },
  { code: "N01", descriptionPt: "Cefaleia", chapter: "N", component: 1 },
  { code: "A98", descriptionPt: "Medicina preventiva / manutenção da saúde", chapter: "A", component: 6 },
  // Allergy & Immunology
  { code: "R97", descriptionPt: "Rinite alérgica", chapter: "R", component: 7 },
  { code: "R96", descriptionPt: "Asma", chapter: "R", component: 7 },
  { code: "S87", descriptionPt: "Dermatite / eczema atópico", chapter: "S", component: 7 },
  { code: "S98", descriptionPt: "Urticária", chapter: "S", component: 7 },
  { code: "A92", descriptionPt: "Alergia / reação alérgica NE", chapter: "A", component: 7 },
  // Psychology
  { code: "P01", descriptionPt: "Sensação de ansiedade / nervosismo / tensão", chapter: "P", component: 1 },
  { code: "P74", descriptionPt: "Distúrbio ansioso / estado de ansiedade", chapter: "P", component: 7 },
  { code: "P76", descriptionPt: "Perturbações depressivas", chapter: "P", component: 7 },
  { code: "P06", descriptionPt: "Perturbação do sono", chapter: "P", component: 1 },
  { code: "P02", descriptionPt: "Reação aguda ao estresse", chapter: "P", component: 1 },
  // Ultrasound & Diagnostics
  { code: "D01", descriptionPt: "Dor abdominal generalizada / cólicas", chapter: "D", component: 1 },
  { code: "W78", descriptionPt: "Gravidez", chapter: "W", component: 7 },
];

interface DevStaffSeed {
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly devPassword: string;
  readonly roles: readonly UserRole[];
  readonly professional?: {
    readonly councilType: CouncilType;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber?: string;
    readonly cboCode: string;
    readonly defaultRoomCode: string;
    readonly signatureTitlePt: string;
    readonly specialties: readonly { readonly code: string; readonly isPrimary: boolean }[];
  };
}

// DEV-ONLY credentials — NEVER used in production (guarded by NODE_ENV !== "production").
const DEV_STAFF_SEEDS: readonly DevStaffSeed[] = [
  {
    email: "admin.medico@clinicachang.local",
    fullName: "Dr. Carlos Chang",
    phone: "71999990001",
    devPassword: "DevOnly!AdminDoctor2026",
    roles: ["ADMIN", "DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "12345",
      councilUf: "BA",
      rqeNumber: "9876",
      cboCode: "225125",
      defaultRoomCode: "CONS-01",
      signatureTitlePt: "Dr. Carlos Chang — CRM-BA 12345 | RQE 9876",
      specialties: [
        { code: "GENERAL_MEDICINE", isPrimary: true },
        { code: "ALLERGY_IMMUNOLOGY", isPrimary: false },
      ],
    },
  },
  {
    email: "medico.usg@clinicachang.local",
    fullName: "Dra. Mariana Oliveira",
    phone: "71999990002",
    devPassword: "DevOnly!Doctor2026",
    roles: ["DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "23456",
      councilUf: "BA",
      cboCode: "225320",
      defaultRoomCode: "USG-01",
      signatureTitlePt: "Dra. Mariana Oliveira — CRM-BA 23456",
      specialties: [
        { code: "ULTRASOUND", isPrimary: true },
        { code: "GENERAL_MEDICINE", isPrimary: false },
      ],
    },
  },
  {
    email: "psicologa@clinicachang.local",
    fullName: "Dra. Beatriz Santos",
    phone: "71999990003",
    devPassword: "DevOnly!Psychologist2026",
    roles: ["PSYCHOLOGIST"],
    professional: {
      councilType: "CRP",
      councilNumber: "03/15432",
      councilUf: "BA",
      cboCode: "251510",
      defaultRoomCode: "PSI-01",
      signatureTitlePt: "Dra. Beatriz Santos — CRP 03/15432",
      specialties: [{ code: "PSYCHOLOGY", isPrimary: true }],
    },
  },
  {
    email: "secretaria@clinicachang.local",
    fullName: "Juliana Ferreira",
    phone: "71999990004",
    devPassword: "DevOnly!Secretary2026",
    roles: ["SECRETARY"],
  },
];

async function countRows(tableName: string): Promise<number> {
  const db = getDb();
  const result = await db.execute<{ count: string }>(
    sql.raw(`SELECT COUNT(*)::text AS count FROM "${tableName}"`),
  );
  const firstRow = result.rows[0];
  return firstRow !== undefined ? Number(firstRow.count) : 0;
}

async function seed(): Promise<void> {
  loadLocalEnvIfNeeded();
  const db = getDb();

  // 1. Specialties
  await db
    .insert(specialties)
    .values(
      SPECIALTY_SEEDS.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        recordDomain: item.recordDomain,
        payloadSchemaKey: item.payloadSchemaKey,
        defaultDurationMin: item.defaultDurationMin,
      })),
    )
    .onConflictDoNothing({ target: specialties.code });

  // 2. Rooms
  await db
    .insert(rooms)
    .values(
      ROOM_SEEDS.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        roomType: item.roomType,
      })),
    )
    .onConflictDoNothing({ target: rooms.code });

  // 3. CID-10 & CIAP-2 Reference Catalogs
  await db
    .insert(cid10Codes)
    .values(
      CID10_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        category: item.category,
      })),
    )
    .onConflictDoNothing({ target: cid10Codes.code });

  await db
    .insert(ciap2Codes)
    .values(
      CIAP2_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        chapter: item.chapter,
        component: item.component,
      })),
    )
    .onConflictDoNothing({ target: ciap2Codes.code });

  // 4. Dev-only sample clinic staff (strictly skipped in production)
  const isProduction = process.env.NODE_ENV === "production";
  if (!isProduction) {
    const allSpecialties = await db.select().from(specialties);
    const specialtyByCode = new Map(allSpecialties.map((row) => [row.code, row.id]));

    const allRooms = await db.select().from(rooms);
    const roomByCode = new Map(allRooms.map((row) => [row.code, row.id]));

    for (const staff of DEV_STAFF_SEEDS) {
      const passwordHash = await hashPassword(staff.devPassword);

      await db
        .insert(users)
        .values({
          email: staff.email,
          passwordHash,
          fullName: staff.fullName,
          phone: staff.phone,
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            passwordHash,
            updatedAt: new Date(),
          },
        });

      const [userRow] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, staff.email))
        .limit(1);

      if (userRow === undefined) {
        throw new Error(`Expected seeded user not found: ${staff.email}`);
      }

      for (const role of staff.roles) {
        await db
          .insert(userRoles)
          .values({
            userId: userRow.id,
            role,
          })
          .onConflictDoNothing({ target: [userRoles.userId, userRoles.role] });
      }

      if (staff.professional !== undefined) {
        const defaultRoomId = roomByCode.get(staff.professional.defaultRoomCode) ?? null;

        await db
          .insert(professionals)
          .values({
            userId: userRow.id,
            councilType: staff.professional.councilType,
            councilNumber: staff.professional.councilNumber,
            councilUf: staff.professional.councilUf,
            rqeNumber: staff.professional.rqeNumber ?? null,
            cboCode: staff.professional.cboCode,
            defaultRoomId,
            signatureTitlePt: staff.professional.signatureTitlePt,
          })
          .onConflictDoNothing({ target: professionals.userId });

        const [profRow] = await db
          .select({ id: professionals.id })
          .from(professionals)
          .where(eq(professionals.userId, userRow.id))
          .limit(1);

        if (profRow === undefined) {
          throw new Error(`Expected seeded professional not found for user: ${staff.email}`);
        }

        for (const spec of staff.professional.specialties) {
          const specialtyId = specialtyByCode.get(spec.code);
          if (specialtyId === undefined) {
            throw new Error(`Unknown specialty code in seed: ${spec.code}`);
          }

          await db
            .insert(professionalSpecialties)
            .values({
              professionalId: profRow.id,
              specialtyId,
              isPrimary: spec.isPrimary,
            })
            .onConflictDoNothing({
              target: [
                professionalSpecialties.professionalId,
                professionalSpecialties.specialtyId,
              ],
            });
        }
      }
    }
  }

  const counts = {
    specialties: await countRows("specialties"),
    rooms: await countRows("rooms"),
    cid10_codes: await countRows("cid10_codes"),
    ciap2_codes: await countRows("ciap2_codes"),
    users: await countRows("users"),
    user_roles: await countRows("user_roles"),
    professionals: await countRows("professionals"),
    professional_specialties: await countRows("professional_specialties"),
  };

  process.stdout.write(
    `Clínica Chang seed completed (env=${process.env.NODE_ENV ?? "development"}): ${JSON.stringify(counts)}\n`,
  );
}

seed()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown seed error";
    process.stderr.write(`Seed failed: ${message}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
