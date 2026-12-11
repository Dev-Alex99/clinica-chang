import { and, asc, count, desc, eq, ilike, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { ZodError, ZodIssueCode } from "zod";
import { patientAllergies, patients } from "@/db/schema";
import type { Patient, PatientAllergy } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, canAccessResource } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { resolveChartAccess } from "@/lib/clinical/chart-access";
import { stripNonDigits } from "@/lib/validators/br";
import {
  createPatientSchema,
  isMinorBirthDate,
  patientIdParamSchema,
  searchPatientsQuerySchema,
  updatePatientSchema,
} from "./patient-schemas";
import type {
  CreatePatientInput,
  SearchPatientsQueryInput,
  UpdatePatientInput,
} from "./patient-schemas";

export type DuplicatePatientField = "cpf" | "cns" | "unknown";

/**
 * Typed domain error mapped to HTTP 404 Not Found.
 */
export class PatientNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "PATIENT_NOT_FOUND" as const;
  public readonly patientId: string;
  public readonly userMessagePtBr = "Paciente não encontrado.";

  constructor(patientId: string) {
    super(`Patient ${patientId} not found`);
    this.name = "PatientNotFoundError";
    this.patientId = patientId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict for unique CPF/CNS violations.
 */
export class DuplicatePatientError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "DUPLICATE_PATIENT" as const;
  public readonly field: DuplicatePatientField;
  public readonly userMessagePtBr: string;

  constructor(field: DuplicatePatientField) {
    const userMessagePtBr =
      field === "cpf"
        ? "Já existe um paciente cadastrado com este CPF."
        : field === "cns"
          ? "Já existe um paciente cadastrado com este Cartão Nacional de Saúde (CNS)."
          : "Já existe um paciente cadastrado com os identificadores informados.";

    super(`Duplicate patient unique constraint violation on field: ${field}`);
    this.name = "DuplicatePatientError";
    this.field = field;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export interface PatientListItem {
  readonly id: string;
  readonly cpf: string | null;
  readonly cns: string | null;
  readonly fullName: string;
  readonly socialName: string | null;
  readonly birthDate: string;
  readonly biologicalSex: Patient["biologicalSex"];
  readonly motherName: string | null;
  readonly phone: string;
  readonly phoneIsWhatsapp: boolean;
  readonly addressCity: string | null;
  readonly addressUf: string | null;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SearchPatientsResult {
  readonly items: readonly PatientListItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface PatientAllergySummary {
  readonly id: string;
  readonly category: PatientAllergy["category"];
  readonly substance: string;
  readonly reaction: string | null;
  readonly severity: PatientAllergy["severity"];
  readonly status: PatientAllergy["status"];
  readonly recordedAt: Date;
}

export interface PatientDetail extends Patient {
  /**
   * Active allergy alerts summary. Populated ONLY for clinical actors authorized
   * to read `clinical_alerts` via RBAC; `null` for non-clinical roles.
   */
  readonly allergies: readonly PatientAllergySummary[] | null;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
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

function mapUniqueViolationToDuplicateError(error: unknown): DuplicatePatientError | null {
  const details = extractPgErrorDetails(error);
  if (details.code !== "23505") {
    return null;
  }

  if (details.constraint === "uq_patients_clinic_cpf") {
    return new DuplicatePatientError("cpf");
  }
  if (details.constraint === "uq_patients_clinic_cns") {
    return new DuplicatePatientError("cns");
  }
  return new DuplicatePatientError("unknown");
}

/**
 * Searches the clinic's patients by normalized CPF, CNS, phone, or ILIKE on fullName / socialName.
 * Returns paginated demographic-only projections; other clinics' patients never match (RLS).
 */
export async function searchPatients(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: SearchPatientsQueryInput,
  clientMeta?: RequestClientMetadata,
): Promise<SearchPatientsResult> {
  assertAuthorized(actor, "patients", "read");

  const query = searchPatientsQuerySchema.parse(rawQuery);
  const filters: SQL[] = [];

  if (!query.includeInactive) {
    filters.push(eq(patients.isActive, true));
  }

  if (query.cpf !== undefined) {
    filters.push(eq(patients.cpf, query.cpf));
  }

  if (query.cns !== undefined) {
    filters.push(eq(patients.cns, query.cns));
  }

  if (query.phone !== undefined) {
    filters.push(ilike(patients.phone, `%${escapeLikePattern(query.phone)}%`));
  }

  if (query.q !== undefined) {
    const escapedTerm = escapeLikePattern(query.q);
    const digits = stripNonDigits(query.q);
    const termMatchers: SQL[] = [
      ilike(patients.fullName, `%${escapedTerm}%`),
      ilike(patients.socialName, `%${escapedTerm}%`),
    ];

    if (digits.length === 11) {
      termMatchers.push(eq(patients.cpf, digits));
    } else if (digits.length === 15) {
      termMatchers.push(eq(patients.cns, digits));
    }

    if (digits.length >= 4 && digits.length <= 13) {
      termMatchers.push(ilike(patients.phone, `%${escapeLikePattern(digits)}%`));
    }

    const combinedTermFilter = or(...termMatchers);
    if (combinedTermFilter !== undefined) {
      filters.push(combinedTermFilter);
    }
  }

  const whereClause = filters.length > 0 ? and(...filters) : undefined;

  return scope.run(async (tx) => {
    const items = await tx
      .select({
        id: patients.id,
        cpf: patients.cpf,
        cns: patients.cns,
        fullName: patients.fullName,
        socialName: patients.socialName,
        birthDate: patients.birthDate,
        biologicalSex: patients.biologicalSex,
        motherName: patients.motherName,
        phone: patients.phone,
        phoneIsWhatsapp: patients.phoneIsWhatsapp,
        addressCity: patients.addressCity,
        addressUf: patients.addressUf,
        isActive: patients.isActive,
        createdAt: patients.createdAt,
        updatedAt: patients.updatedAt,
      })
      .from(patients)
      .where(whereClause)
      .orderBy(asc(patients.fullName), desc(patients.createdAt))
      .limit(query.limit)
      .offset(query.offset);
    const [totalRow] = await tx.select({ total: count() }).from(patients).where(whereClause);
    const total = Number(totalRow?.total ?? 0);

    // Listing patients is a read of personal data (LGPD). The search text is never logged.
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENTS_LISTED",
      resourceType: "patient",
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { resultCount: items.length, offset: query.offset, filtered: filters.length > 0 },
    });

    return { items, total, limit: query.limit, offset: query.offset };
  });
}

/**
 * Loads a single patient by ID, records a fail-closed `PATIENT_VIEWED` audit event,
 * and includes active allergy alerts ONLY if the actor is authorized to read `clinical_alerts`
 * and has the patient's chart open (spec 03, ticket 20); the registration data needs neither.
 */
export async function getPatientById(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
): Promise<PatientDetail> {
  assertAuthorized(actor, "patients", "read");

  const patientId = patientIdParamSchema.parse(rawId);
  const mayReadClinicalAlerts = canAccessResource(actor, "clinical_alerts", "read");

  return scope.run(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }
    const canReadClinicalAlerts =
      mayReadClinicalAlerts && (await resolveChartAccess(tx, actor, patient.id)).basis !== "NONE";

    const allergies: readonly PatientAllergySummary[] | null = canReadClinicalAlerts
      ? await tx
          .select({
            id: patientAllergies.id,
            category: patientAllergies.category,
            substance: patientAllergies.substance,
            reaction: patientAllergies.reaction,
            severity: patientAllergies.severity,
            status: patientAllergies.status,
            recordedAt: patientAllergies.recordedAt,
          })
          .from(patientAllergies)
          .where(
            and(
              eq(patientAllergies.patientId, patient.id),
              eq(patientAllergies.status, "ACTIVE"),
            ),
          )
          .orderBy(desc(patientAllergies.recordedAt))
      : null;

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_VIEWED",
      resourceType: "patient",
      resourceId: patient.id,
      patientId: patient.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        includesClinicalAlerts: canReadClinicalAlerts,
      },
    });

    return {
      ...patient,
      allergies,
    };
  });
}

/**
 * Creates a new patient of the scope's clinic in an atomic transaction with a fail-closed `PATIENT_CREATED` audit event.
 * Translates PostgreSQL unique constraint violations (23505) on CPF/CNS into `DuplicatePatientError` (409).
 * CPF and CNS are unique per clinic: a person registered in another clinic is not a duplicate.
 */
export async function createPatient(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreatePatientInput,
  clientMeta?: RequestClientMetadata,
): Promise<Patient> {
  assertAuthorized(actor, "patients", "create");

  const parsed = createPatientSchema.parse(rawInput);
  const patientId = generateUuidV7();

  try {
    return await scope.run(async (tx) => {
      const [created] = await tx
        .insert(patients)
        .values({
          id: patientId,
          cpf: parsed.cpf ?? null,
          cns: parsed.cns ?? null,
          fullName: parsed.fullName,
          socialName: parsed.socialName ?? null,
          birthDate: parsed.birthDate,
          biologicalSex: parsed.biologicalSex,
          genderIdentity: parsed.genderIdentity ?? null,
          raceColor: parsed.raceColor,
          motherName: parsed.motherNameUnknown ? null : (parsed.motherName ?? null),
          nationalityCode: parsed.nationalityCode,
          maritalStatus: parsed.maritalStatus ?? null,
          occupation: parsed.occupation ?? null,
          phone: parsed.phone,
          phoneIsWhatsapp: parsed.phoneIsWhatsapp,
          email: parsed.email ?? null,
          addressCep: parsed.addressCep ?? null,
          addressStreet: parsed.addressStreet ?? null,
          addressNumber: parsed.addressNumber ?? null,
          addressComplement: parsed.addressComplement ?? null,
          addressNeighborhood: parsed.addressNeighborhood ?? null,
          addressCity: parsed.addressCity ?? null,
          addressIbgeCode: parsed.addressIbgeCode ?? null,
          addressUf: parsed.addressUf,
          guardianName: parsed.guardianName ?? null,
          guardianCpf: parsed.guardianCpf ?? null,
          guardianRelationship: parsed.guardianRelationship ?? null,
          emergencyContactName: parsed.emergencyContactName ?? null,
          emergencyContactPhone: parsed.emergencyContactPhone ?? null,
          createdBy: actor.userId,
        })
        .returning();

      if (created === undefined) {
        throw new Error("Patient insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "PATIENT_CREATED",
        resourceType: "patient",
        resourceId: created.id,
        patientId: created.id,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          hasCpf: created.cpf !== null,
          hasCns: created.cns !== null,
        },
      });

      return created;
    });
  } catch (error: unknown) {
    const duplicateError = mapUniqueViolationToDuplicateError(error);
    if (duplicateError !== null) {
      throw duplicateError;
    }
    throw error;
  }
}

/**
 * Updates an existing patient in an atomic transaction with a fail-closed `PATIENT_UPDATED` audit event.
 * Re-validates e-SUS/CadSUS minor guardian and mother-name invariants against the merged patient state.
 */
export async function updatePatient(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  rawInput: UpdatePatientInput,
  clientMeta?: RequestClientMetadata,
): Promise<Patient> {
  assertAuthorized(actor, "patients", "update");

  const patientId = patientIdParamSchema.parse(rawId);
  const parsed = updatePatientSchema.parse(rawInput);

  try {
    return await scope.run(async (tx) => {
      const [existing] = await tx
        .select()
        .from(patients)
        .where(eq(patients.id, patientId))
        .limit(1);

      if (existing === undefined) {
        throw new PatientNotFoundError(patientId);
      }

      const nextBirthDate = parsed.birthDate ?? existing.birthDate;
      const nextGuardianName =
        parsed.guardianName !== undefined ? parsed.guardianName : existing.guardianName;
      const nextGuardianRelationship =
        parsed.guardianRelationship !== undefined
          ? parsed.guardianRelationship
          : existing.guardianRelationship;
      const nextMotherName =
        parsed.motherNameUnknown === true
          ? null
          : parsed.motherName !== undefined
            ? parsed.motherName
            : existing.motherName;

      if (
        parsed.motherName === null &&
        parsed.motherNameUnknown !== true
      ) {
        throw new ZodError([
          {
            code: ZodIssueCode.custom,
            path: ["motherName"],
            message: "Nome da mãe é obrigatório (ou marque como desconhecido).",
          },
        ]);
      }

      if (isMinorBirthDate(nextBirthDate)) {
        if (nextGuardianName === null || nextGuardianName.trim().length < 2) {
          throw new ZodError([
            {
              code: ZodIssueCode.custom,
              path: ["guardianName"],
              message: "Nome do responsável legal é obrigatório para menores de 18 anos.",
            },
          ]);
        }
        if (nextGuardianRelationship === null || nextGuardianRelationship.trim().length < 2) {
          throw new ZodError([
            {
              code: ZodIssueCode.custom,
              path: ["guardianRelationship"],
              message: "Vínculo do responsável legal é obrigatório para menores de 18 anos.",
            },
          ]);
        }
      }

      const updateValues: Partial<typeof patients.$inferInsert> = {
        updatedAt: new Date(),
      };
      const updatedFields: string[] = [];

      const assign = <K extends keyof typeof patients.$inferInsert>(
        key: K,
        value: (typeof patients.$inferInsert)[K],
      ): void => {
        updateValues[key] = value;
        updatedFields.push(String(key));
      };

      if (parsed.cpf !== undefined) assign("cpf", parsed.cpf);
      if (parsed.cns !== undefined) assign("cns", parsed.cns);
      if (parsed.fullName !== undefined) assign("fullName", parsed.fullName);
      if (parsed.socialName !== undefined) assign("socialName", parsed.socialName);
      if (parsed.birthDate !== undefined) assign("birthDate", parsed.birthDate);
      if (parsed.biologicalSex !== undefined) assign("biologicalSex", parsed.biologicalSex);
      if (parsed.genderIdentity !== undefined) assign("genderIdentity", parsed.genderIdentity);
      if (parsed.raceColor !== undefined) assign("raceColor", parsed.raceColor);
      if (parsed.motherName !== undefined || parsed.motherNameUnknown === true) {
        assign("motherName", nextMotherName);
      }
      if (parsed.nationalityCode !== undefined) assign("nationalityCode", parsed.nationalityCode);
      if (parsed.maritalStatus !== undefined) assign("maritalStatus", parsed.maritalStatus);
      if (parsed.occupation !== undefined) assign("occupation", parsed.occupation);
      if (parsed.phone !== undefined) assign("phone", parsed.phone);
      if (parsed.phoneIsWhatsapp !== undefined) assign("phoneIsWhatsapp", parsed.phoneIsWhatsapp);
      if (parsed.email !== undefined) assign("email", parsed.email);
      if (parsed.addressCep !== undefined) assign("addressCep", parsed.addressCep);
      if (parsed.addressStreet !== undefined) assign("addressStreet", parsed.addressStreet);
      if (parsed.addressNumber !== undefined) assign("addressNumber", parsed.addressNumber);
      if (parsed.addressComplement !== undefined) {
        assign("addressComplement", parsed.addressComplement);
      }
      if (parsed.addressNeighborhood !== undefined) {
        assign("addressNeighborhood", parsed.addressNeighborhood);
      }
      if (parsed.addressCity !== undefined) assign("addressCity", parsed.addressCity);
      if (parsed.addressIbgeCode !== undefined) assign("addressIbgeCode", parsed.addressIbgeCode);
      if (parsed.addressUf !== undefined) assign("addressUf", parsed.addressUf);
      if (parsed.guardianName !== undefined) assign("guardianName", parsed.guardianName);
      if (parsed.guardianCpf !== undefined) assign("guardianCpf", parsed.guardianCpf);
      if (parsed.guardianRelationship !== undefined) {
        assign("guardianRelationship", parsed.guardianRelationship);
      }
      if (parsed.emergencyContactName !== undefined) {
        assign("emergencyContactName", parsed.emergencyContactName);
      }
      if (parsed.emergencyContactPhone !== undefined) {
        assign("emergencyContactPhone", parsed.emergencyContactPhone);
      }
      if (parsed.isActive !== undefined) assign("isActive", parsed.isActive);

      const [updated] = await tx
        .update(patients)
        .set(updateValues)
        .where(eq(patients.id, patientId))
        .returning();

      if (updated === undefined) {
        throw new PatientNotFoundError(patientId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "PATIENT_UPDATED",
        resourceType: "patient",
        resourceId: updated.id,
        patientId: updated.id,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          updatedFields,
        },
      });

      return updated;
    });
  } catch (error: unknown) {
    const duplicateError = mapUniqueViolationToDuplicateError(error);
    if (duplicateError !== null) {
      throw duplicateError;
    }
    throw error;
  }
}
