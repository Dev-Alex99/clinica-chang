import { and, asc, desc, eq } from "drizzle-orm";
import { patientAllergies, patients, professionals, users } from "@/db/schema";
import type { PatientAllergy } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { allergyIdParamSchema, createAllergySchema, updateAllergySchema } from "./clinical-schemas";
import type { CreateAllergyInput, UpdateAllergyInput } from "./clinical-schemas";
import type { ProfessionalSummary } from "./clinical-service";
import { insertPatientAllergyWithAudit } from "./patient-allergy-insert";

/**
 * Recorded allergies (persistent clinical alerts) of a clinic's patients. Every operation runs in
 * the caller's TenantScope: a patient or allergy of another clinic does not exist here (404).
 */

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

export interface PatientAllergyDetail extends PatientAllergy {
  readonly recordedByProfessional: ProfessionalSummary;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function requireRecorderProfessionalId(actor: AuthActor): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_alerts",
      action: "create",
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

async function assertPatientExists(tx: TenantTx, patientId: string): Promise<void> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);

  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }
}

async function loadRecorder(tx: TenantTx, professionalId: string): Promise<ProfessionalSummary> {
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
    .where(eq(professionals.id, professionalId))
    .limit(1);

  if (profRow === undefined) {
    throw new Error("Recorder professional not found");
  }
  return profRow;
}

/**
 * Lists all recorded allergies (persistent clinical alerts) for a patient.
 * Explicitly enforces `clinical_alerts` RBAC (denies SECRETARY and ADMIN-only).
 */
export async function listPatientAllergies(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<readonly PatientAllergyDetail[]> {
  assertAuthorized(actor, "clinical_alerts", "read");

  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    await assertPatientExists(tx, patientId);

    const rows = await tx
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

    await recordAuditEvent(tx, {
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
  });
}

/**
 * Creates a persistent patient allergy alert in an atomic transaction with fail-closed auditing.
 */
export async function createPatientAllergy(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: CreateAllergyInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientAllergyDetail> {
  assertAuthorized(actor, "clinical_alerts", "create");
  const recordedBy = requireRecorderProfessionalId(actor);

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = createAllergySchema.parse(rawInput);

  return scope.run(async (tx) => {
    await assertPatientExists(tx, patientId);

    const created = await insertPatientAllergyWithAudit(tx, actor, patientId, recordedBy, parsed, clientMeta);

    return {
      ...created,
      recordedByProfessional: await loadRecorder(tx, recordedBy),
    };
  });
}

/**
 * Updates an existing patient allergy alert in an atomic transaction with fail-closed auditing.
 */
export async function updatePatientAllergy(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawAllergyId: string,
  rawInput: UpdateAllergyInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientAllergyDetail> {
  assertAuthorized(actor, "clinical_alerts", "update");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const allergyId = allergyIdParamSchema.parse(rawAllergyId);
  const parsed = updateAllergySchema.parse(rawInput);

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(patientAllergies)
      .where(and(eq(patientAllergies.id, allergyId), eq(patientAllergies.patientId, patientId)))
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

    return {
      ...updated,
      recordedByProfessional: await loadRecorder(tx, updated.recordedBy),
    };
  });
}
