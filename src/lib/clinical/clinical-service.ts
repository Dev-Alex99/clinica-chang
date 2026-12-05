import { createHash } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  ciap2Codes,
  cid10Codes,
  clinicalRecordAddendums,
  clinicalRecords,
  encounters,
  patientAllergies,
  patients,
  professionals,
  specialties,
  users,
} from "@/db/schema";
import type {
  ClinicalRecord,
  ClinicalRecordAddendum,
  PatientAllergy,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  allergyIdParamSchema,
  clinicalRecordIdParamSchema,
  createAddendumSchema,
  createAllergySchema,
  createClinicalRecordSchema,
  listClinicalRecordsQuerySchema,
  searchCodesQuerySchema,
  specialtyPayloadSchema,
  updateAllergySchema,
  updateClinicalRecordSchema,
} from "./clinical-schemas";
import type {
  CreateAddendumInput,
  CreateAllergyInput,
  CreateClinicalRecordInput,
  ListClinicalRecordsQueryInput,
  SearchCodesQueryInput,
  SpecialtyPayload,
  UpdateAllergyInput,
  UpdateClinicalRecordInput,
} from "./clinical-schemas";

/**
 * Typed domain error mapped to HTTP 404 Not Found when a clinical record does not exist.
 */
export class ClinicalRecordNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CLINICAL_RECORD_NOT_FOUND" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr = "Prontuário clínico não encontrado.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} not found`);
    this.name = "ClinicalRecordNotFoundError";
    this.recordId = recordId;
  }
}

/** HTTP 409: the draft was saved elsewhere after this editor loaded it. */
export class ClinicalRecordStaleError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_STALE" as const;
  public readonly userMessagePtBr =
    "Este prontuário foi alterado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} changed since it was loaded`);
    this.name = "ClinicalRecordStaleError";
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when attempting to mutate a SIGNED record (CFM).
 */
export class ClinicalRecordImmutableError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_IMMUTABLE" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr =
    "Prontuário já assinado não pode ser alterado. Utilize um Adendo.";

  constructor(recordId: string) {
    super(`Clinical record ${recordId} is SIGNED and immutable`);
    this.name = "ClinicalRecordImmutableError";
    this.recordId = recordId;
  }
}

/**
 * Typed domain error mapped to HTTP 422 Unprocessable Entity for clinical domain rule violations.
 */
export class ClinicalValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "CLINICAL_VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string, internalMessage?: string) {
    super(internalMessage ?? userMessagePtBr);
    this.name = "ClinicalValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

/**
 * Typed domain error mapped to HTTP 404 Not Found when an allergy record does not exist.
 */
export class AllergyNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ALLERGY_NOT_FOUND" as const;
  public readonly allergyId: string;
  public readonly userMessagePtBr = "Registro de alergia não encontrado.";

  constructor(allergyId: string) {
    super(`Allergy ${allergyId} not found`);
    this.name = "AllergyNotFoundError";
    this.allergyId = allergyId;
  }
}

export interface ProfessionalSummary {
  readonly id: string;
  readonly fullName: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly signatureTitlePt: string;
}

export interface ClinicalRecordAddendumDetail extends ClinicalRecordAddendum {
  readonly author: ProfessionalSummary;
}

export interface ClinicalRecordDetail extends Omit<ClinicalRecord, "specialtyPayload"> {
  readonly specialtyPayload: SpecialtyPayload;
  readonly specialtyCode: string;
  readonly specialtyNamePt: string;
  readonly professional: ProfessionalSummary;
  readonly addendums: readonly ClinicalRecordAddendumDetail[];
}

export interface PatientAllergyDetail extends PatientAllergy {
  readonly recordedByProfessional: ProfessionalSummary;
}

export interface Cid10CodeItem {
  readonly code: string;
  readonly descriptionPt: string;
  readonly category: string | null;
}

export interface Ciap2CodeItem {
  readonly code: string;
  readonly descriptionPt: string;
  readonly chapter: string;
  readonly component: number;
}

export type SearchClinicalCodesResult =
  | {
      readonly system: "CID10";
      readonly items: readonly Cid10CodeItem[];
    }
  | {
      readonly system: "CIAP2";
      readonly items: readonly Ciap2CodeItem[];
    };

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function requireActorProfessionalId(
  actor: AuthActor,
  resource: "clinical_records" | "clinical_alerts",
  action: "create" | "update" | "sign",
): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource,
      action,
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function deriveSchemaVersionKey(payload: SpecialtyPayload): string {
  switch (payload.specialty) {
    case "CLINICA_GERAL":
      return `general_medicine_v${payload.schemaVersion}`;
    case "ALERGOLOGIA":
      return `allergy_immunology_v${payload.schemaVersion}`;
    case "ULTRASSONOGRAFIA":
      return `ultrasound_v${payload.schemaVersion}`;
  }
}

/**
 * Recursively produces a deterministic JSON representation with sorted object keys
 * so SHA-256 content hashes are invariant to property insertion order.
 */
function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  const entries = Object.entries(value).sort(([keyA], [keyB]) => keyA.localeCompare(keyB));
  const normalized: Record<string, unknown> = {};
  for (const [key, entry] of entries) {
    if (entry !== undefined) {
      normalized[key] = canonicalizeValue(entry);
    }
  }
  return normalized;
}

function computeSha256Hex(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

/**
 * Computes the deterministic SHA-256 content hash for a clinical record prior to signing.
 */
export function computeClinicalRecordContentHash(record: {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly subjective: string | null;
  readonly objective: string | null;
  readonly assessment: string | null;
  readonly plan: string | null;
  readonly vitalSigns: Record<string, unknown> | null;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly schemaVersion: string;
  readonly specialtyPayload: SpecialtyPayload;
}): string {
  return computeSha256Hex({
    id: record.id,
    encounterId: record.encounterId,
    patientId: record.patientId,
    professionalId: record.professionalId,
    specialtyId: record.specialtyId,
    subjective: record.subjective,
    objective: record.objective,
    assessment: record.assessment,
    plan: record.plan,
    vitalSigns: record.vitalSigns,
    primaryCid10Code: record.primaryCid10Code,
    secondaryCid10Codes: record.secondaryCid10Codes,
    ciap2Codes: record.ciap2Codes,
    schemaVersion: record.schemaVersion,
    specialtyPayload: record.specialtyPayload,
  });
}

function computeAddendumContentHash(addendum: {
  readonly clinicalRecordId: string;
  readonly authorProfessionalId: string;
  readonly reason: string;
  readonly content: string;
}): string {
  return computeSha256Hex({
    clinicalRecordId: addendum.clinicalRecordId,
    authorProfessionalId: addendum.authorProfessionalId,
    reason: addendum.reason,
    content: addendum.content,
  });
}

interface PgErrorDetails {
  readonly code?: string;
  readonly constraint?: string;
}

function extractPgErrorDetails(error: unknown): PgErrorDetails {
  if (typeof error !== "object" || error === null) {
    return {};
  }

  if ("code" in error && typeof error.code === "string") {
    const constraint =
      "constraint" in error && typeof error.constraint === "string"
        ? error.constraint
        : undefined;
    return constraint !== undefined ? { code: error.code, constraint } : { code: error.code };
  }

  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    return extractPgErrorDetails(error.cause);
  }

  return {};
}

function parsePersistedSpecialtyPayload(rawPayload: Record<string, unknown>): SpecialtyPayload {
  const parsed = specialtyPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new ClinicalValidationError(
      "Payload estruturado da especialidade corrompido ou incompatível.",
      "Stored specialty_payload failed Zod validation on read",
    );
  }
  return parsed.data;
}

async function hydrateClinicalRecords(
  dbOrTx: DbOrTx,
  whereClause: SQL | undefined,
  options?: { readonly limit?: number; readonly offset?: number },
): Promise<ClinicalRecordDetail[]> {
  const baseQuery = dbOrTx
    .select({
      record: clinicalRecords,
      specialtyCode: specialties.code,
      specialtyNamePt: specialties.namePt,
      professionalId: professionals.id,
      professionalFullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(clinicalRecords)
    .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
    .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(whereClause)
    .orderBy(desc(clinicalRecords.createdAt));

  const rows =
    options?.limit !== undefined
      ? await baseQuery.limit(options.limit).offset(options.offset ?? 0)
      : await baseQuery;

  if (rows.length === 0) {
    return [];
  }

  const recordIds = rows.map((row) => row.record.id);
  const addendumRows = await dbOrTx
    .select({
      addendum: clinicalRecordAddendums,
      authorId: professionals.id,
      authorFullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(clinicalRecordAddendums)
    .innerJoin(professionals, eq(clinicalRecordAddendums.authorProfessionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(inArray(clinicalRecordAddendums.clinicalRecordId, recordIds))
    .orderBy(asc(clinicalRecordAddendums.createdAt));

  const addendumsByRecordId = new Map<string, ClinicalRecordAddendumDetail[]>();
  for (const row of addendumRows) {
    const detail: ClinicalRecordAddendumDetail = {
      ...row.addendum,
      author: {
        id: row.authorId,
        fullName: row.authorFullName,
        councilType: row.councilType,
        councilNumber: row.councilNumber,
        councilUf: row.councilUf,
        signatureTitlePt: row.signatureTitlePt,
      },
    };
    const existingList = addendumsByRecordId.get(row.addendum.clinicalRecordId);
    if (existingList !== undefined) {
      existingList.push(detail);
    } else {
      addendumsByRecordId.set(row.addendum.clinicalRecordId, [detail]);
    }
  }

  return rows.map((row) => {
    const validatedPayload = parsePersistedSpecialtyPayload(row.record.specialtyPayload);
    return {
      ...row.record,
      specialtyPayload: validatedPayload,
      specialtyCode: row.specialtyCode,
      specialtyNamePt: row.specialtyNamePt,
      professional: {
        id: row.professionalId,
        fullName: row.professionalFullName,
        councilType: row.councilType,
        councilNumber: row.councilNumber,
        councilUf: row.councilUf,
        signatureTitlePt: row.signatureTitlePt,
      },
      addendums: addendumsByRecordId.get(row.record.id) ?? [],
    };
  });
}

async function validateCid10CodesExist(
  dbOrTx: DbOrTx,
  primaryCode: string | null | undefined,
  secondaryCodes: readonly string[] | undefined,
): Promise<void> {
  const codesToCheck = new Set<string>();
  if (primaryCode !== undefined && primaryCode !== null) {
    codesToCheck.add(primaryCode);
  }
  if (secondaryCodes !== undefined) {
    for (const code of secondaryCodes) {
      codesToCheck.add(code);
    }
  }

  if (codesToCheck.size === 0) {
    return;
  }

  const codeList = Array.from(codesToCheck);
  const existing = await dbOrTx
    .select({ code: cid10Codes.code })
    .from(cid10Codes)
    .where(and(inArray(cid10Codes.code, codeList), eq(cid10Codes.isActive, true)));

  const existingSet = new Set(existing.map((row) => row.code));
  const missing = codeList.filter((code) => !existingSet.has(code));
  if (missing.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CID-10 não encontrado(s) no catálogo: ${missing.join(", ")}.`,
    );
  }
}

async function validateCiap2CodesExist(
  dbOrTx: DbOrTx,
  codes: readonly string[] | undefined,
): Promise<void> {
  if (codes === undefined || codes.length === 0) {
    return;
  }

  const uniqueCodes = Array.from(new Set(codes));
  const existing = await dbOrTx
    .select({ code: ciap2Codes.code })
    .from(ciap2Codes)
    .where(and(inArray(ciap2Codes.code, uniqueCodes), eq(ciap2Codes.isActive, true)));

  const existingSet = new Set(existing.map((row) => row.code));
  const missing = uniqueCodes.filter((code) => !existingSet.has(code));
  if (missing.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CIAP-2 não encontrado(s) no catálogo: ${missing.join(", ")}.`,
    );
  }
}

/**
 * Lists medical clinical records filtered by `patientId` and/or `encounterId`,
 * including append-only addendums and professional CRM metadata.
 * Records a fail-closed `CLINICAL_RECORD_VIEWED` audit event before returning.
 */
export async function listClinicalRecords(
  actor: AuthActor,
  rawFilters: ListClinicalRecordsQueryInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly ClinicalRecordDetail[]> {
  assertAuthorized(actor, "clinical_records", "read");

  const filters = listClinicalRecordsQuerySchema.parse(rawFilters);
  const conditions: SQL[] = [];

  if (filters.patientId !== undefined) {
    conditions.push(eq(clinicalRecords.patientId, filters.patientId));
  }
  if (filters.encounterId !== undefined) {
    conditions.push(eq(clinicalRecords.encounterId, filters.encounterId));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const items = await hydrateClinicalRecords(db, whereClause, {
    limit: filters.limit,
    offset: filters.offset,
  });

  const auditedPatientId = filters.patientId ?? items[0]?.patientId ?? null;
  const auditedResourceId = items.length === 1 ? (items[0]?.id ?? null) : null;

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "CLINICAL_RECORD_VIEWED",
    resourceType: "clinical_record",
    resourceId: auditedResourceId,
    patientId: auditedPatientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      viewType: "list",
      resultCount: items.length,
      hasPatientFilter: filters.patientId !== undefined,
      hasEncounterFilter: filters.encounterId !== undefined,
    },
  });

  return items;
}

/**
 * Loads a single medical clinical record by ID with addendums and professional metadata.
 * Records a fail-closed `CLINICAL_RECORD_VIEWED` audit event before returning.
 */
export async function getClinicalRecordById(
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordDetail> {
  assertAuthorized(actor, "clinical_records", "read");

  const recordId = clinicalRecordIdParamSchema.parse(rawId);
  const [detail] = await hydrateClinicalRecords(db, eq(clinicalRecords.id, recordId), {
    limit: 1,
  });

  if (detail === undefined) {
    throw new ClinicalRecordNotFoundError(recordId);
  }

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "CLINICAL_RECORD_VIEWED",
    resourceType: "clinical_record",
    resourceId: detail.id,
    patientId: detail.patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      viewType: "detail",
      status: detail.status,
      addendumCount: detail.addendums.length,
    },
  });

  return detail;
}

/**
 * Creates a new `DRAFT` medical clinical record linked to an encounter, patient, and physician.
 * Validates the versioned `specialtyPayload` and records an atomic fail-closed `CLINICAL_RECORD_CREATED` audit event.
 */
export async function createClinicalRecord(
  actor: AuthActor,
  rawInput: CreateClinicalRecordInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordDetail> {
  assertAuthorized(actor, "clinical_records", "create");
  const professionalId = requireActorProfessionalId(actor, "clinical_records", "create");

  const parsed = createClinicalRecordSchema.parse(rawInput);

  try {
    return await db.transaction(async (tx) => {
      const [encounter] = await tx
        .select()
        .from(encounters)
        .where(eq(encounters.id, parsed.encounterId))
        .limit(1);

      if (encounter === undefined) {
        throw new ClinicalValidationError(
          "Atendimento não encontrado para criação do prontuário.",
        );
      }

      if (encounter.professionalId !== professionalId) {
        throw new AuthorizationError({
          actorId: actor.userId,
          resource: "clinical_records",
          action: "create",
          userMessagePtBr:
            "Este atendimento pertence a outro profissional. Peça à recepção para reencaminhar o paciente.",
        });
      }

      if (parsed.patientId !== undefined && parsed.patientId !== encounter.patientId) {
        throw new ClinicalValidationError(
          "O paciente informado não corresponde ao paciente do atendimento.",
        );
      }

      const targetSpecialtyId = parsed.specialtyId ?? encounter.specialtyId;
      const [specialty] = await tx
        .select()
        .from(specialties)
        .where(eq(specialties.id, targetSpecialtyId))
        .limit(1);

      if (specialty === undefined) {
        throw new ClinicalValidationError("Especialidade não encontrada.");
      }

      if (specialty.recordDomain !== "MEDICAL") {
        throw new ClinicalValidationError(
          "Registros de psicologia devem ser armazenados no prontuário psicológico isolado.",
        );
      }

      const [existingForEncounter] = await tx
        .select({ id: clinicalRecords.id })
        .from(clinicalRecords)
        .where(eq(clinicalRecords.encounterId, encounter.id))
        .limit(1);

      if (existingForEncounter !== undefined) {
        throw new ClinicalValidationError(
          "Já existe um prontuário clínico vinculado a este atendimento.",
        );
      }

      await validateCid10CodesExist(
        tx,
        parsed.primaryCid10Code,
        parsed.secondaryCid10Codes,
      );
      await validateCiap2CodesExist(tx, parsed.ciap2Codes);

      const recordId = generateUuidV7();
      const schemaVersion = deriveSchemaVersionKey(parsed.specialtyPayload);
      const resolvedVitalSigns =
        parsed.vitalSigns !== undefined
          ? parsed.vitalSigns
          : parsed.specialtyPayload.specialty === "CLINICA_GERAL" &&
              parsed.specialtyPayload.vitals !== undefined
            ? parsed.specialtyPayload.vitals
            : null;

      await tx.insert(clinicalRecords).values({
        id: recordId,
        encounterId: encounter.id,
        patientId: encounter.patientId,
        professionalId,
        specialtyId: specialty.id,
        subjective: parsed.subjective ?? null,
        objective: parsed.objective ?? null,
        assessment: parsed.assessment ?? null,
        plan: parsed.plan ?? null,
        vitalSigns: resolvedVitalSigns,
        primaryCid10Code: parsed.primaryCid10Code ?? null,
        secondaryCid10Codes: parsed.secondaryCid10Codes,
        ciap2Codes: parsed.ciap2Codes,
        schemaVersion,
        specialtyPayload: parsed.specialtyPayload,
        status: "DRAFT",
        signedAt: null,
        contentHash: null,
      });

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "CLINICAL_RECORD_CREATED",
        resourceType: "clinical_record",
        resourceId: recordId,
        patientId: encounter.patientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          encounterId: encounter.id,
          specialtyCode: specialty.code,
          schemaVersion,
        },
      });

      const [hydrated] = await hydrateClinicalRecords(tx, eq(clinicalRecords.id, recordId), {
        limit: 1,
      });
      if (hydrated === undefined) {
        throw new Error("Created clinical record could not be reloaded");
      }
      return hydrated;
    });
  } catch (error: unknown) {
    const pgDetails = extractPgErrorDetails(error);
    if (pgDetails.code === "23505") {
      throw new ClinicalValidationError(
        "Já existe um prontuário clínico vinculado a este atendimento.",
      );
    }
    throw error;
  }
}

/**
 * Updates a `DRAFT` medical clinical record atomically with fail-closed auditing.
 * Rejects any mutation on a `SIGNED` record with `ClinicalRecordImmutableError` (409).
 */
export async function updateClinicalRecord(
  actor: AuthActor,
  rawId: string,
  rawInput: UpdateClinicalRecordInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordDetail> {
  assertAuthorized(actor, "clinical_records", "update");

  const recordId = clinicalRecordIdParamSchema.parse(rawId);
  const parsed = updateClinicalRecordSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }

    if (existing.status === "SIGNED") {
      throw new ClinicalRecordImmutableError(recordId);
    }

    assertAuthorized(actor, "clinical_records", "update", {
      recordOwnerProfessionalId: existing.professionalId,
      recordStatus: existing.status,
    });

    if (
      parsed.expectedUpdatedAt !== undefined &&
      Date.parse(parsed.expectedUpdatedAt) !== existing.updatedAt.getTime() &&
      (parsed.editorId === undefined || parsed.editorId !== existing.lastEditorId)
    ) {
      throw new ClinicalRecordStaleError(recordId);
    }

    await validateCid10CodesExist(
      tx,
      parsed.primaryCid10Code,
      parsed.secondaryCid10Codes,
    );
    await validateCiap2CodesExist(tx, parsed.ciap2Codes);

    const updateValues: Partial<typeof clinicalRecords.$inferInsert> = {
      updatedAt: new Date(),
      lastEditorId: parsed.editorId ?? null,
    };
    const updatedFields: string[] = [];

    const assign = <K extends keyof typeof clinicalRecords.$inferInsert>(
      key: K,
      value: (typeof clinicalRecords.$inferInsert)[K],
    ): void => {
      updateValues[key] = value;
      updatedFields.push(String(key));
    };

    if (parsed.subjective !== undefined) assign("subjective", parsed.subjective);
    if (parsed.objective !== undefined) assign("objective", parsed.objective);
    if (parsed.assessment !== undefined) assign("assessment", parsed.assessment);
    if (parsed.plan !== undefined) assign("plan", parsed.plan);
    if (parsed.vitalSigns !== undefined) assign("vitalSigns", parsed.vitalSigns);
    if (parsed.primaryCid10Code !== undefined) {
      assign("primaryCid10Code", parsed.primaryCid10Code);
    }
    if (parsed.secondaryCid10Codes !== undefined) {
      assign("secondaryCid10Codes", parsed.secondaryCid10Codes);
    }
    if (parsed.ciap2Codes !== undefined) assign("ciap2Codes", parsed.ciap2Codes);
    if (parsed.specialtyPayload !== undefined) {
      assign("specialtyPayload", parsed.specialtyPayload);
      assign("schemaVersion", deriveSchemaVersionKey(parsed.specialtyPayload));
      if (
        parsed.vitalSigns === undefined &&
        parsed.specialtyPayload.specialty === "CLINICA_GERAL" &&
        parsed.specialtyPayload.vitals !== undefined
      ) {
        assign("vitalSigns", parsed.specialtyPayload.vitals);
      }
    }

    await tx
      .update(clinicalRecords)
      .set(updateValues)
      .where(eq(clinicalRecords.id, recordId));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINICAL_RECORD_UPDATED",
      resourceType: "clinical_record",
      resourceId: existing.id,
      patientId: existing.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        updatedFields,
      },
    });

    const [hydrated] = await hydrateClinicalRecords(tx, eq(clinicalRecords.id, recordId), {
      limit: 1,
    });
    if (hydrated === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    return hydrated;
  });
}

/**
 * Signs and permanently locks a `DRAFT` medical clinical record by computing a deterministic
 * SHA-256 `contentHash` over SOAP, specialty payload, and CID-10/CIAP-2 codes.
 * Records an atomic fail-closed `CLINICAL_RECORD_SIGNED` audit event.
 */
export async function signClinicalRecord(
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordDetail> {
  assertAuthorized(actor, "clinical_records", "sign");

  const recordId = clinicalRecordIdParamSchema.parse(rawId);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }

    if (existing.status === "SIGNED") {
      throw new ClinicalRecordImmutableError(recordId);
    }

    assertAuthorized(actor, "clinical_records", "sign", {
      recordOwnerProfessionalId: existing.professionalId,
      recordStatus: existing.status,
    });

    const validatedPayload = parsePersistedSpecialtyPayload(existing.specialtyPayload);
    const contentHash = computeClinicalRecordContentHash({
      id: existing.id,
      encounterId: existing.encounterId,
      patientId: existing.patientId,
      professionalId: existing.professionalId,
      specialtyId: existing.specialtyId,
      subjective: existing.subjective,
      objective: existing.objective,
      assessment: existing.assessment,
      plan: existing.plan,
      vitalSigns: existing.vitalSigns,
      primaryCid10Code: existing.primaryCid10Code,
      secondaryCid10Codes: existing.secondaryCid10Codes,
      ciap2Codes: existing.ciap2Codes,
      schemaVersion: existing.schemaVersion,
      specialtyPayload: validatedPayload,
    });

    const signedAt = new Date();

    await tx
      .update(clinicalRecords)
      .set({
        status: "SIGNED",
        signedAt,
        contentHash,
        updatedAt: signedAt,
      })
      .where(eq(clinicalRecords.id, recordId));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINICAL_RECORD_SIGNED",
      resourceType: "clinical_record",
      resourceId: existing.id,
      patientId: existing.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        contentHash,
        schemaVersion: existing.schemaVersion,
      },
    });

    const [hydrated] = await hydrateClinicalRecords(tx, eq(clinicalRecords.id, recordId), {
      limit: 1,
    });
    if (hydrated === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    return hydrated;
  });
}

/**
 * Appends an immutable addendum (`clinical_record_addendums`) to an already `SIGNED` clinical record.
 * Records an atomic fail-closed `CLINICAL_ADDENDUM_CREATED` audit event.
 */
export async function addClinicalRecordAddendum(
  actor: AuthActor,
  rawRecordId: string,
  rawInput: CreateAddendumInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordAddendumDetail> {
  assertAuthorized(actor, "clinical_records", "create");
  const authorProfessionalId = requireActorProfessionalId(actor, "clinical_records", "create");

  const recordId = clinicalRecordIdParamSchema.parse(rawRecordId);
  const parsed = createAddendumSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [record] = await tx
      .select({
        id: clinicalRecords.id,
        patientId: clinicalRecords.patientId,
        status: clinicalRecords.status,
      })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .limit(1);

    if (record === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }

    if (record.status !== "SIGNED") {
      throw new ClinicalValidationError(
        "Adendos só podem ser adicionados a prontuários já assinados.",
      );
    }

    const addendumId = generateUuidV7();
    const contentHash = computeAddendumContentHash({
      clinicalRecordId: record.id,
      authorProfessionalId,
      reason: parsed.reason,
      content: parsed.content,
    });

    const [created] = await tx
      .insert(clinicalRecordAddendums)
      .values({
        id: addendumId,
        clinicalRecordId: record.id,
        authorProfessionalId,
        reason: parsed.reason,
        content: parsed.content,
        contentHash,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Clinical record addendum insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINICAL_ADDENDUM_CREATED",
      resourceType: "clinical_record_addendum",
      resourceId: created.id,
      patientId: record.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        clinicalRecordId: record.id,
        contentHash,
      },
    });

    const [authorRow] = await tx
      .select({
        id: professionals.id,
        fullName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(professionals.id, authorProfessionalId))
      .limit(1);

    if (authorRow === undefined) {
      throw new Error("Author professional record not found");
    }

    return {
      ...created,
      author: authorRow,
    };
  });
}

/**
 * Lists all recorded allergies (persistent clinical alerts) for a patient.
 * Explicitly enforces `clinical_alerts` RBAC (denies SECRETARY and ADMIN-only).
 */
export async function listPatientAllergies(
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly PatientAllergyDetail[]> {
  assertAuthorized(actor, "clinical_alerts", "read");

  const patientId = patientIdParamSchema.parse(rawPatientId);

  const [patient] = await db
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);

  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }

  const rows = await db
    .select({
      allergy: patientAllergies,
      professionalId: professionals.id,
      professionalFullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      signatureTitlePt: professionals.signatureTitlePt,
    })
    .from(patientAllergies)
    .innerJoin(professionals, eq(patientAllergies.recordedBy, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(patientAllergies.patientId, patientId))
    .orderBy(asc(patientAllergies.status), desc(patientAllergies.recordedAt));

  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action: "PATIENT_ALLERGIES_VIEWED",
    resourceType: "patient_allergy",
    resourceId: null,
    patientId,
    ipAddress: clientMeta?.ipAddress ?? null,
    userAgent: clientMeta?.userAgent ?? null,
    metadata: {
      resultCount: rows.length,
    },
  });

  return rows.map((row) => ({
    ...row.allergy,
    recordedByProfessional: {
      id: row.professionalId,
      fullName: row.professionalFullName,
      councilType: row.councilType,
      councilNumber: row.councilNumber,
      councilUf: row.councilUf,
      signatureTitlePt: row.signatureTitlePt,
    },
  }));
}

/**
 * Creates a persistent patient allergy alert in an atomic transaction with fail-closed auditing.
 */
export async function createPatientAllergy(
  actor: AuthActor,
  rawPatientId: string,
  rawInput: CreateAllergyInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PatientAllergyDetail> {
  assertAuthorized(actor, "clinical_alerts", "create");
  const recordedBy = requireActorProfessionalId(actor, "clinical_alerts", "create");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = createAllergySchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const allergyId = generateUuidV7();
    const [created] = await tx
      .insert(patientAllergies)
      .values({
        id: allergyId,
        patientId,
        category: parsed.category,
        substance: parsed.substance,
        reaction: parsed.reaction ?? null,
        severity: parsed.severity,
        status: parsed.status,
        recordedBy,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Patient allergy insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_ALLERGY_CREATED",
      resourceType: "patient_allergy",
      resourceId: created.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        category: created.category,
        severity: created.severity,
        status: created.status,
      },
    });

    const [profRow] = await tx
      .select({
        id: professionals.id,
        fullName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(professionals.id, recordedBy))
      .limit(1);

    if (profRow === undefined) {
      throw new Error("Recorder professional not found");
    }

    return {
      ...created,
      recordedByProfessional: profRow,
    };
  });
}

/**
 * Updates an existing patient allergy alert in an atomic transaction with fail-closed auditing.
 */
export async function updatePatientAllergy(
  actor: AuthActor,
  rawPatientId: string,
  rawAllergyId: string,
  rawInput: UpdateAllergyInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PatientAllergyDetail> {
  assertAuthorized(actor, "clinical_alerts", "update");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const allergyId = allergyIdParamSchema.parse(rawAllergyId);
  const parsed = updateAllergySchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(patientAllergies)
      .where(
        and(eq(patientAllergies.id, allergyId), eq(patientAllergies.patientId, patientId)),
      )
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new AllergyNotFoundError(allergyId);
    }

    const updateValues: Partial<typeof patientAllergies.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    const assign = <K extends keyof typeof patientAllergies.$inferInsert>(
      key: K,
      value: (typeof patientAllergies.$inferInsert)[K],
    ): void => {
      updateValues[key] = value;
      updatedFields.push(String(key));
    };

    if (parsed.category !== undefined) assign("category", parsed.category);
    if (parsed.substance !== undefined) assign("substance", parsed.substance);
    if (parsed.reaction !== undefined) assign("reaction", parsed.reaction);
    if (parsed.severity !== undefined) assign("severity", parsed.severity);
    if (parsed.status !== undefined) assign("status", parsed.status);

    const [updated] = await tx
      .update(patientAllergies)
      .set(updateValues)
      .where(eq(patientAllergies.id, allergyId))
      .returning();

    if (updated === undefined) {
      throw new AllergyNotFoundError(allergyId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_ALLERGY_UPDATED",
      resourceType: "patient_allergy",
      resourceId: updated.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        updatedFields,
        status: updated.status,
      },
    });

    const [profRow] = await tx
      .select({
        id: professionals.id,
        fullName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(professionals.id, updated.recordedBy))
      .limit(1);

    if (profRow === undefined) {
      throw new Error("Recorder professional not found");
    }

    return {
      ...updated,
      recordedByProfessional: profRow,
    };
  });
}

/**
 * Autocomplete search over active CID-10 or CIAP-2 reference catalogs.
 * Accessible only to clinical professionals with active CRM or CRP council registrations.
 */
export async function searchClinicalCodes(
  actor: AuthActor,
  rawQuery: SearchCodesQueryInput,
  db: AppDatabase = getDb(),
): Promise<SearchClinicalCodesResult> {
  const isAuthorizedClinicalActor =
    canAccessResource(actor, "clinical_records", "read") ||
    (actor.isActive !== false &&
      hasRole(actor, "PSYCHOLOGIST") &&
      hasActiveCouncil(actor, "CRP"));

  if (!isAuthorizedClinicalActor) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      userMessagePtBr: "Acesso negado para consulta de catálogos clínicos.",
    });
  }

  const query = searchCodesQuerySchema.parse(rawQuery);
  const trimmedQ = query.q.trim();

  if (query.system === "CID10") {
    const conditions: SQL[] = [eq(cid10Codes.isActive, true)];
    if (trimmedQ.length > 0) {
      const escaped = escapeLikePattern(trimmedQ);
      const matcher = or(
        ilike(cid10Codes.code, `%${escaped}%`),
        ilike(cid10Codes.descriptionPt, `%${escaped}%`),
      );
      if (matcher !== undefined) {
        conditions.push(matcher);
      }
    }

    const items = await db
      .select({
        code: cid10Codes.code,
        descriptionPt: cid10Codes.descriptionPt,
        category: cid10Codes.category,
      })
      .from(cid10Codes)
      .where(and(...conditions))
      .orderBy(asc(cid10Codes.code))
      .limit(query.limit);

    return { system: "CID10", items };
  }

  const conditions: SQL[] = [eq(ciap2Codes.isActive, true)];
  if (trimmedQ.length > 0) {
    const escaped = escapeLikePattern(trimmedQ);
    const matcher = or(
      ilike(ciap2Codes.code, `%${escaped}%`),
      ilike(ciap2Codes.descriptionPt, `%${escaped}%`),
    );
    if (matcher !== undefined) {
      conditions.push(matcher);
    }
  }

  const items = await db
    .select({
      code: ciap2Codes.code,
      descriptionPt: ciap2Codes.descriptionPt,
      chapter: ciap2Codes.chapter,
      component: ciap2Codes.component,
    })
    .from(ciap2Codes)
    .where(and(...conditions))
    .orderBy(asc(ciap2Codes.code))
    .limit(query.limit);

  return { system: "CIAP2", items };
}
