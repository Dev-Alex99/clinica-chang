import { createHash } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { clinics, patientPrivacyRecords, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  formatClinicAddress,
  formatClinicCity,
  getClinicBranding,
} from "@/lib/clinic/clinic-branding";
import { getPlatformName } from "@/lib/env";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { formatBahiaDateCompact } from "@/lib/patients/prontuario-export-data";
import { renderArt19DeclarationPdfBytes } from "./art19-declaration-renderer";
import type { PrivacyNoticeClinic } from "./privacy-notice-service";

export interface Art19DeclarationExportResult {
  readonly pdfBytes: Uint8Array;
  readonly filename: string;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function canExportPrivacyDeclaration(actor: AuthActor): boolean {
  if (actor.isActive === false || actor.roles.length === 0) {
    return false;
  }
  return hasRole(actor, "ADMIN") || (hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM"));
}

function present(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Generates the LGPD Art. 19, II Complete Administrative Declaration PDF for a patient.
 *
 * Security & Compliance Invariants:
 * - Allowed for `ADMIN` and active-CRM `DOCTOR` only; denies `SECRETARY` and `PSYCHOLOGIST`-only
 *   (403 + `ACCESS_DENIED` audit log).
 * - Contains ZERO clinical, medical, or psychology record content — strictly administrative civil
 *   identification, Art. 19 II processing metadata, DPO details, and `patient_privacy_records`.
 * - Audits `PATIENT_PRIVACY_DECLARATION_EXPORTED` atomically inside the transaction.
 */
export async function exportPatientPrivacyDeclarationPdf(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<Art19DeclarationExportResult> {
  const parsedCheck = patientIdParamSchema.safeParse(rawPatientId);
  const safeAuditPatientId = parsedCheck.success ? parsedCheck.data : null;

  if (!canExportPrivacyDeclaration(actor)) {
    await scope.run((tx) =>
      recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "patient_privacy_declaration",
        resourceId: safeAuditPatientId,
        patientId: safeAuditPatientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          reason: "Only ADMIN or active-CRM DOCTOR may export LGPD Art. 19 II declaration",
        },
      }),
    );

    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "privacy_requests",
      action: "export",
      userMessagePtBr:
        "Acesso negado: apenas administradores ou médicos com CRM ativo podem emitir a declaração completa de privacidade (LGPD Art. 19, II).",
    });
  }

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const exportedAt = new Date();

  return scope.run(async (tx) => {
    const [patient] = await tx.select().from(patients).where(eq(patients.id, patientId)).limit(1);
    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const clinic = await getClinicBranding(tx);
    const [clinicRow] = await tx
      .select()
      .from(clinics)
      .where(sql`${clinics.id} = app_current_clinic_id()`)
      .limit(1);
    if (clinicRow === undefined) {
      throw new Error("The clinic of the current scope does not exist");
    }

    const noticeClinic: PrivacyNoticeClinic = {
      slug: clinicRow.slug,
      displayName: clinicRow.displayName,
      legalName: clinicRow.legalName,
      cnpj: present(clinicRow.cnpj),
      address: formatClinicAddress(clinicRow),
      city: formatClinicCity(clinicRow),
      phone: present(clinicRow.phone),
      email: present(clinicRow.email),
      dpoName: present(clinicRow.dpoName),
      dpoEmail: present(clinicRow.dpoEmail),
      dpoPhone: present(clinicRow.dpoPhone),
    };

    const privacyRecords = await tx
      .select()
      .from(patientPrivacyRecords)
      .where(eq(patientPrivacyRecords.patientId, patientId))
      .orderBy(desc(patientPrivacyRecords.recordedAt), desc(patientPrivacyRecords.id));

    const pdfBytes = await renderArt19DeclarationPdfBytes({
      clinic,
      noticeClinic,
      platformName: getPlatformName(),
      patient,
      privacyRecords,
      exportedAt,
    });

    const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_PRIVACY_DECLARATION_EXPORTED",
      resourceType: "patient_privacy_declaration",
      resourceId: patient.id,
      patientId: patient.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        legalBasis: "LGPD_ART_19_II",
        privacyRecordsCount: privacyRecords.length,
        excludedClinicalContent: true,
        excludedPsychologyRecords: true,
        pdfSha256,
      },
    });

    const dateCompact = formatBahiaDateCompact(exportedAt);
    const safeIdPrefix = patient.id.replace(/[^a-f0-9-]/gi, "").slice(0, 8);
    const filename = `declaracao-privacidade-art19-${safeIdPrefix}-${dateCompact}.pdf`;

    return { pdfBytes, filename };
  });
}
