import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import {
  attachments,
  clinicalDocumentFiles,
  clinics,
  professionals,
  psychologyRecordAddendums,
  psychologyRecords,
  userRoles,
  users,
} from "@/db/schema";
import { decryptPsychologyPayload } from "@/lib/psychology/crypto";
import { objectKeyBelongsToClinic } from "@/lib/storage/clinic-object-store";
import { isValidObjectKey } from "@/lib/storage/object-store";

/**
 * Every clinic-scoped table in `public` (all tables with `clinic_id`, sorted alphabetically).
 * Verified against the PostgreSQL catalog and `GLOBAL_TABLES` in tests so no new table is missed.
 */
export const CLINIC_EXPORT_TABLES = [
  "appointments",
  "attachments",
  "audit_logs",
  "chart_access_grants",
  "clinic_invitations",
  "clinical_document_files",
  "clinical_documents",
  "clinical_record_addendums",
  "clinical_record_images",
  "clinical_records",
  "clinical_templates",
  "consent_terms",
  "data_subject_requests",
  "document_issuance_requests",
  "document_share_links",
  "encounter_triages",
  "encounters",
  "exam_orders",
  "immunotherapy_courses",
  "immunotherapy_dose_reactions",
  "immunotherapy_doses",
  "internal_referrals",
  "observations",
  "patient_allergies",
  "patient_allergy_reports",
  "patient_conditions",
  "patient_medications",
  "patient_onboarding_links",
  "patient_privacy_records",
  "patients",
  "payments",
  "product_tour_progress",
  "professional_schedules",
  "professional_specialties",
  "professionals",
  "psychology_record_addendums",
  "psychology_records",
  "rooms",
  "schedule_blocks",
  "service_prices",
  "specialties",
  "tv_display_devices",
  "user_roles",
] as const;

export type ClinicExportTable = (typeof CLINIC_EXPORT_TABLES)[number];

export type ClinicExportErrorCode =
  | "CLINIC_NOT_FOUND"
  | "OUTPUT_DIR_NOT_EMPTY"
  | "PSYCHOLOGIST_NOT_IN_CLINIC"
  | "PROFESSIONAL_NOT_CRP"
  | "OUT_OF_SCOPE_STORAGE_KEY";

const ERROR_MESSAGES: Readonly<Record<ClinicExportErrorCode, string>> = {
  CLINIC_NOT_FOUND: "No clinic has this slug.",
  OUTPUT_DIR_NOT_EMPTY: "Export output directory already exists and is not empty.",
  PSYCHOLOGIST_NOT_IN_CLINIC: "The requested professional does not belong to this clinic.",
  PROFESSIONAL_NOT_CRP:
    "Only a professional with an active CRP council type may decrypt psychology records.",
  OUT_OF_SCOPE_STORAGE_KEY: "A referenced storage key does not belong to the target clinic.",
};

export class ClinicExportError extends Error {
  constructor(readonly code: ClinicExportErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "ClinicExportError";
  }
}

export interface ExportedMember {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly phone: string | null;
  readonly isActive: boolean;
  readonly mfaEnabled: boolean;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly roles: readonly string[];
  readonly professional: {
    readonly id: string;
    readonly councilType: string;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber: string | null;
    readonly cboCode: string;
    readonly signatureTitlePt: string;
    readonly isActive: boolean;
  } | null;
}

export interface DecryptedPsychologyBundle {
  readonly schemaVersion: "1.0";
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly professionalId: string;
  readonly councilType: "CRP";
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly exportedAt: string;
  readonly records: readonly {
    readonly id: string;
    readonly encounterId: string;
    readonly patientId: string;
    readonly psychologistId: string;
    readonly sessionNumber: number | null;
    readonly status: string;
    readonly signedAt: string | null;
    readonly contentHash: string | null;
    readonly multidisciplinarySummary: string | null;
    readonly encryptionKeyId: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly content: unknown;
    readonly addendums: readonly {
      readonly id: string;
      readonly psychologistId: string;
      readonly contentHash: string;
      readonly encryptionKeyId: string;
      readonly createdAt: string;
      readonly content: unknown;
    }[];
  }[];
}

export interface StorageFileRef {
  readonly id: string;
  readonly storageKey: string;
}

export interface ClinicExportSnapshot {
  readonly clinicId: ClinicId;
  readonly clinicSlug: string;
  readonly clinicRow: Record<string, unknown>;
  readonly members: readonly ExportedMember[];
  readonly tables: ReadonlyMap<ClinicExportTable, readonly Record<string, unknown>[]>;
  readonly documentFiles: readonly StorageFileRef[];
  readonly attachmentFiles: readonly StorageFileRef[];
  readonly decryptedPsychology: DecryptedPsychologyBundle | null;
}

const jsonbRowSchema = z.object({
  row_data: z.record(z.string(), z.unknown()),
});

export function compareAscii(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function parseDecryptedJson(plaintext: string): unknown {
  try {
    return JSON.parse(plaintext) as unknown;
  } catch {
    return plaintext;
  }
}

/**
 * Reads a consistent REPEATABLE READ snapshot of every table, non-sensitive member profile,
 * validated storage key list, and (when explicitly requested) one CRP psychologist's decrypted
 * psychology records for a single clinic.
 */
export async function readClinicExportSnapshot(
  owner: PlatformDb,
  slug: string,
  decryptPsychologyFor: string | undefined,
  exportedAt: string,
): Promise<ClinicExportSnapshot> {
  return platformTransaction(owner, async (tx) => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);

    const [clinic] = await tx.select().from(clinics).where(eq(clinics.slug, slug)).limit(1);
    if (clinic === undefined) {
      throw new ClinicExportError("CLINIC_NOT_FOUND");
    }
    const clinicId = parseClinicId(clinic.id);

    const clinicJsonResult = await tx.execute(
      sql`SELECT to_jsonb(c) AS row_data FROM public.clinics c WHERE c.id = ${clinicId}::uuid`,
    );
    const clinicRow = jsonbRowSchema.parse(clinicJsonResult.rows[0]).row_data;

    let targetPsychologist: {
      readonly id: string;
      readonly councilNumber: string;
      readonly councilUf: string;
    } | null = null;
    if (decryptPsychologyFor !== undefined) {
      const [professional] = await tx
        .select({
          id: professionals.id,
          councilType: professionals.councilType,
          councilNumber: professionals.councilNumber,
          councilUf: professionals.councilUf,
        })
        .from(professionals)
        .where(
          and(eq(professionals.clinicId, clinicId), eq(professionals.id, decryptPsychologyFor)),
        )
        .limit(1);
      if (professional === undefined) {
        throw new ClinicExportError("PSYCHOLOGIST_NOT_IN_CLINIC");
      }
      if (professional.councilType !== "CRP") {
        throw new ClinicExportError("PROFESSIONAL_NOT_CRP");
      }
      targetPsychologist = {
        id: professional.id,
        councilNumber: professional.councilNumber,
        councilUf: professional.councilUf,
      };
    }

    const tables = new Map<ClinicExportTable, readonly Record<string, unknown>[]>();
    for (const tableName of CLINIC_EXPORT_TABLES) {
      const orderClause =
        tableName === "professional_specialties"
          ? sql`ORDER BY t.professional_id ASC, t.specialty_id ASC`
          : sql`ORDER BY t.id ASC`;
      const result = await tx.execute(
        sql`SELECT to_jsonb(t) AS row_data FROM public.${sql.identifier(tableName)} t WHERE t.clinic_id = ${clinicId}::uuid ${orderClause}`,
      );
      tables.set(
        tableName,
        result.rows.map((row) => jsonbRowSchema.parse(row).row_data),
      );
    }

    // Non-sensitive member metadata (never passwordHash, mfaSecretEnc, or recovery codes).
    const roleRows = await tx
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.clinicId, clinicId))
      .orderBy(asc(userRoles.userId), asc(userRoles.role));
    const profRows = await tx
      .select({
        id: professionals.id,
        userId: professionals.userId,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
        cboCode: professionals.cboCode,
        signatureTitlePt: professionals.signatureTitlePt,
        isActive: professionals.isActive,
      })
      .from(professionals)
      .where(eq(professionals.clinicId, clinicId))
      .orderBy(asc(professionals.userId));

    const memberUserIds = [
      ...new Set([...roleRows.map((row) => row.userId), ...profRows.map((row) => row.userId)]),
    ].sort(compareAscii);

    const userRows =
      memberUserIds.length === 0
        ? []
        : await tx
            .select({
              id: users.id,
              email: users.email,
              fullName: users.fullName,
              phone: users.phone,
              isActive: users.isActive,
              mfaEnabled: users.mfaEnabled,
              lastLoginAt: users.lastLoginAt,
              createdAt: users.createdAt,
              updatedAt: users.updatedAt,
            })
            .from(users)
            .where(inArray(users.id, memberUserIds))
            .orderBy(asc(users.id));

    const rolesByUser = new Map<string, string[]>();
    for (const row of roleRows) {
      const existing = rolesByUser.get(row.userId) ?? [];
      existing.push(row.role);
      rolesByUser.set(row.userId, existing);
    }
    const profByUser = new Map(profRows.map((row) => [row.userId, row]));

    const members: ExportedMember[] = userRows.map((user) => {
      const prof = profByUser.get(user.id);
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        isActive: user.isActive,
        mfaEnabled: user.mfaEnabled,
        lastLoginAt: user.lastLoginAt === null ? null : user.lastLoginAt.toISOString(),
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
        roles: rolesByUser.get(user.id) ?? [],
        professional:
          prof === undefined
            ? null
            : {
                id: prof.id,
                councilType: prof.councilType,
                councilNumber: prof.councilNumber,
                councilUf: prof.councilUf,
                rqeNumber: prof.rqeNumber,
                cboCode: prof.cboCode,
                signatureTitlePt: prof.signatureTitlePt,
                isActive: prof.isActive,
              },
      };
    });

    const documentFiles = await tx
      .select({ id: clinicalDocumentFiles.id, storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.clinicId, clinicId))
      .orderBy(asc(clinicalDocumentFiles.storageKey));
    const attachmentFiles = await tx
      .select({ id: attachments.id, storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicId))
      .orderBy(asc(attachments.storageKey));

    for (const file of [...documentFiles, ...attachmentFiles]) {
      if (
        !isValidObjectKey(file.storageKey) ||
        !objectKeyBelongsToClinic(clinicId, file.storageKey)
      ) {
        throw new ClinicExportError("OUT_OF_SCOPE_STORAGE_KEY");
      }
    }

    let decryptedPsychology: DecryptedPsychologyBundle | null = null;
    if (targetPsychologist !== null) {
      const psyRecords = await tx
        .select()
        .from(psychologyRecords)
        .where(
          and(
            eq(psychologyRecords.clinicId, clinicId),
            eq(psychologyRecords.psychologistId, targetPsychologist.id),
          ),
        )
        .orderBy(asc(psychologyRecords.createdAt), asc(psychologyRecords.id));

      const psyAddendums = await tx
        .select()
        .from(psychologyRecordAddendums)
        .where(
          and(
            eq(psychologyRecordAddendums.clinicId, clinicId),
            eq(psychologyRecordAddendums.psychologistId, targetPsychologist.id),
          ),
        )
        .orderBy(asc(psychologyRecordAddendums.createdAt), asc(psychologyRecordAddendums.id));

      const addendumsByRecord = new Map<
        string,
        {
          readonly id: string;
          readonly psychologistId: string;
          readonly contentHash: string;
          readonly encryptionKeyId: string;
          readonly createdAt: string;
          readonly content: unknown;
        }[]
      >();
      for (const addendum of psyAddendums) {
        const plaintext = decryptPsychologyPayload({
          ciphertext: addendum.encryptedContent,
          iv: addendum.encryptionIv,
          authTag: addendum.encryptionAuthTag,
          keyId: addendum.encryptionKeyId,
        });
        const list = addendumsByRecord.get(addendum.psychologyRecordId) ?? [];
        list.push({
          id: addendum.id,
          psychologistId: addendum.psychologistId,
          contentHash: addendum.contentHash,
          encryptionKeyId: addendum.encryptionKeyId,
          createdAt: addendum.createdAt.toISOString(),
          content: parseDecryptedJson(plaintext),
        });
        addendumsByRecord.set(addendum.psychologyRecordId, list);
      }

      decryptedPsychology = {
        schemaVersion: "1.0",
        clinicId,
        clinicSlug: clinic.slug,
        professionalId: targetPsychologist.id,
        councilType: "CRP",
        councilNumber: targetPsychologist.councilNumber,
        councilUf: targetPsychologist.councilUf,
        exportedAt,
        records: psyRecords.map((record) => {
          const plaintext = decryptPsychologyPayload({
            ciphertext: record.encryptedPayload,
            iv: record.encryptionIv,
            authTag: record.encryptionAuthTag,
            keyId: record.encryptionKeyId,
          });
          return {
            id: record.id,
            encounterId: record.encounterId,
            patientId: record.patientId,
            psychologistId: record.psychologistId,
            sessionNumber: record.sessionNumber,
            status: record.status,
            signedAt: record.signedAt === null ? null : record.signedAt.toISOString(),
            contentHash: record.contentHash,
            multidisciplinarySummary: record.multidisciplinarySummary,
            encryptionKeyId: record.encryptionKeyId,
            createdAt: record.createdAt.toISOString(),
            updatedAt: record.updatedAt.toISOString(),
            content: parseDecryptedJson(plaintext),
            addendums: addendumsByRecord.get(record.id) ?? [],
          };
        }),
      };
    }

    return {
      clinicId,
      clinicSlug: clinic.slug,
      clinicRow,
      members,
      tables,
      documentFiles,
      attachmentFiles,
      decryptedPsychology,
    };
  });
}
