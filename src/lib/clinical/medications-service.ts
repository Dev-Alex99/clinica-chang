import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  patientMedications,
  patients,
  professionals,
  users,
} from "@/db/schema";
import type { PatientMedication } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { ClinicalValidationError } from "./clinical-service";
import type { ProfessionalSummary } from "./clinical-service";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function getTodayBahiaIsoDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const optionalNullableText = (maxLength: number) =>
  z.preprocess(
    normalizeOptionalText,
    z.string().max(maxLength, `Deve ter no máximo ${maxLength} caracteres.`).nullable().optional(),
  );

const optionalNullableIsoDateSchema = z.preprocess(
  normalizeOptionalText,
  z
    .string()
    .regex(ISO_DATE_REGEX, "Data deve estar no formato AAAA-MM-DD.")
    .nullable()
    .optional(),
);

export const medicationIdParamSchema = z
  .string()
  .uuid("Identificador do medicamento inválido.");

export const createMedicationSchema = z.object({
  medicationName: z
    .string()
    .trim()
    .min(2, "Nome do medicamento é obrigatório.")
    .max(200, "Nome do medicamento deve ter no máximo 200 caracteres."),
  dosage: optionalNullableText(120),
  frequency: optionalNullableText(120),
  route: optionalNullableText(80),
  isContinuous: z.boolean().optional().default(true),
  startedAt: optionalNullableIsoDateSchema,
  notes: optionalNullableText(2000),
});

export const patchMedicationSchema = z
  .object({
    medicationId: z.string().uuid("Identificador do medicamento inválido.").optional(),
    id: z.string().uuid("Identificador do medicamento inválido.").optional(),
    isActive: z.boolean().optional(),
    dosage: optionalNullableText(120),
    frequency: optionalNullableText(120),
    route: optionalNullableText(80),
    isContinuous: z.boolean().optional(),
    startedAt: optionalNullableIsoDateSchema,
    stoppedAt: optionalNullableIsoDateSchema,
    notes: optionalNullableText(2000),
  })
  .refine((data) => data.medicationId !== undefined || data.id !== undefined, {
    path: ["medicationId"],
    message: "Identificador do medicamento é obrigatório.",
  })
  .refine(
    (data) =>
      data.isActive !== undefined ||
      data.dosage !== undefined ||
      data.frequency !== undefined ||
      data.route !== undefined ||
      data.isContinuous !== undefined ||
      data.startedAt !== undefined ||
      data.stoppedAt !== undefined ||
      data.notes !== undefined,
    {
      message: "Informe ao menos um campo para atualização do medicamento.",
    },
  );

export type CreateMedicationInput = z.input<typeof createMedicationSchema>;
export type PatchMedicationInput = z.input<typeof patchMedicationSchema>;

/**
 * Typed domain error mapped to HTTP 404 Not Found when a patient medication does not exist.
 */
export class MedicationNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "MEDICATION_NOT_FOUND" as const;
  public readonly medicationId: string;
  public readonly userMessagePtBr = "Medicamento não encontrado.";

  constructor(medicationId: string) {
    super(`Medication ${medicationId} not found`);
    this.name = "MedicationNotFoundError";
    this.medicationId = medicationId;
  }
}

export interface PatientMedicationDetail extends PatientMedication {
  readonly recordedByProfessional: ProfessionalSummary;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function requireActorProfessionalId(
  actor: AuthActor,
  action: "create" | "update",
): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_alerts",
      action,
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

async function loadProfessionalSummary(
  dbOrTx: DbOrTx,
  professionalId: string,
): Promise<ProfessionalSummary> {
  const [profRow] = await dbOrTx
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
 * Lists all recorded medications for a patient (active first, then stopped).
 * Strictly enforces `clinical_alerts` RBAC (`DOCTOR` only; psychology access is
 * restricted by default per docs/03; 403 for everyone else) and writes a fail-closed
 * `PATIENT_MEDICATIONS_VIEWED` audit event.
 */
export async function listPatientMedications(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<readonly PatientMedicationDetail[]> {
  assertAuthorized(actor, "clinical_alerts", "read");

  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const rows = await tx
      .select({
        medication: patientMedications,
        professionalId: professionals.id,
        professionalFullName: users.fullName,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        signatureTitlePt: professionals.signatureTitlePt,
      })
      .from(patientMedications)
      .innerJoin(
        professionals,
        eq(patientMedications.recordedByProfessionalId, professionals.id),
      )
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(eq(patientMedications.patientId, patientId))
      .orderBy(desc(patientMedications.isActive), desc(patientMedications.createdAt));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_MEDICATIONS_VIEWED",
      resourceType: "patient_medication",
      resourceId: null,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        resultCount: rows.length,
      },
    });

    return rows.map((row) => ({
      ...row.medication,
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
 * Records an active medication for a patient in an atomic transaction with fail-closed auditing.
 * Strictly enforces `clinical_alerts` create RBAC (`DOCTOR` with active CRM only).
 */
export async function createPatientMedication(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: CreateMedicationInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientMedicationDetail> {
  assertAuthorized(actor, "clinical_alerts", "create");
  const recordedByProfessionalId = requireActorProfessionalId(actor, "create");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = createMedicationSchema.parse(rawInput);

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const medicationId = generateUuidV7();
    const [created] = await tx
      .insert(patientMedications)
      .values({
        id: medicationId,
        patientId,
        medicationName: parsed.medicationName,
        dosage: parsed.dosage ?? null,
        frequency: parsed.frequency ?? null,
        route: parsed.route ?? null,
        isContinuous: parsed.isContinuous,
        isActive: true,
        startedAt: parsed.startedAt ?? null,
        stoppedAt: null,
        notes: parsed.notes ?? null,
        recordedByProfessionalId,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Patient medication insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_MEDICATION_CREATED",
      resourceType: "patient_medication",
      resourceId: created.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        isContinuous: created.isContinuous,
        isActive: created.isActive,
      },
    });

    const profRow = await loadProfessionalSummary(tx, recordedByProfessionalId);

    return {
      ...created,
      recordedByProfessional: profRow,
    };
  });
}

/**
 * Updates an existing patient medication (e.g., toggling active/stopped, updating dosage/frequency/notes)
 * in an atomic transaction with fail-closed auditing.
 * Automatically sets `stoppedAt` (America/Bahia date) when deactivated and clears it when reactivated.
 * Strictly enforces `clinical_alerts` update RBAC (`DOCTOR` with active CRM only).
 */
export async function updatePatientMedication(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: PatchMedicationInput,
  clientMeta?: RequestClientMetadata,
): Promise<PatientMedicationDetail> {
  assertAuthorized(actor, "clinical_alerts", "update");

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const parsed = patchMedicationSchema.parse(rawInput);

  const targetMedicationId = parsed.medicationId ?? parsed.id;
  if (targetMedicationId === undefined) {
    throw new ClinicalValidationError("Identificador do medicamento é obrigatório.");
  }

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(patientMedications)
      .where(
        and(
          eq(patientMedications.id, targetMedicationId),
          eq(patientMedications.patientId, patientId),
        ),
      )
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new MedicationNotFoundError(targetMedicationId);
    }

    const updateValues: Partial<typeof patientMedications.$inferInsert> = {
      updatedAt: new Date(),
    };
    const updatedFields: string[] = [];

    const assign = <K extends keyof typeof patientMedications.$inferInsert>(
      key: K,
      value: (typeof patientMedications.$inferInsert)[K],
    ): void => {
      updateValues[key] = value;
      updatedFields.push(String(key));
    };

    if (parsed.dosage !== undefined) assign("dosage", parsed.dosage);
    if (parsed.frequency !== undefined) assign("frequency", parsed.frequency);
    if (parsed.route !== undefined) assign("route", parsed.route);
    if (parsed.isContinuous !== undefined) assign("isContinuous", parsed.isContinuous);
    if (parsed.startedAt !== undefined) assign("startedAt", parsed.startedAt);
    if (parsed.notes !== undefined) assign("notes", parsed.notes);

    if (parsed.isActive !== undefined) {
      assign("isActive", parsed.isActive);
      if (parsed.isActive === false && existing.isActive) {
        assign(
          "stoppedAt",
          parsed.stoppedAt !== undefined ? parsed.stoppedAt : getTodayBahiaIsoDate(),
        );
      } else if (parsed.isActive === true && !existing.isActive) {
        assign("stoppedAt", parsed.stoppedAt !== undefined ? parsed.stoppedAt : null);
      } else if (parsed.stoppedAt !== undefined) {
        assign("stoppedAt", parsed.stoppedAt);
      }
    } else if (parsed.stoppedAt !== undefined) {
      assign("stoppedAt", parsed.stoppedAt);
    }

    const [updated] = await tx
      .update(patientMedications)
      .set(updateValues)
      .where(eq(patientMedications.id, targetMedicationId))
      .returning();

    if (updated === undefined) {
      throw new MedicationNotFoundError(targetMedicationId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_MEDICATION_UPDATED",
      resourceType: "patient_medication",
      resourceId: updated.id,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        updatedFields,
        previousActive: existing.isActive,
        isActive: updated.isActive,
      },
    });

    const profRow = await loadProfessionalSummary(tx, updated.recordedByProfessionalId);

    return {
      ...updated,
      recordedByProfessional: profRow,
    };
  });
}
