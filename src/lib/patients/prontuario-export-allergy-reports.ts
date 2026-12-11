import { asc, eq, inArray } from "drizzle-orm";
import { patientAllergies, patientAllergyReports, professionals, users } from "@/db/schema";
import type { AllergyReportSource, AllergyReportStatus } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { formatDateTimeBahiaPtBr } from "@/lib/documents/pdf-renderer";

/**
 * Allergies the patient declared (e.g. in pre-registration) belong to the data subject, so the
 * LGPD Art. 18 export lists all of them with their review outcome, not only the pending ones.
 */

const REPORT_STATUS_PT: Readonly<Record<AllergyReportStatus, string>> = {
  PENDING_REVIEW: "Pendente de verificação",
  CONFIRMED: "Confirmada",
  DISMISSED: "Descartada",
};

const REPORT_SOURCE_PT: Readonly<Record<AllergyReportSource, string>> = {
  ONBOARDING: "Pré-cadastro",
};

export interface ExportAllergyReportItem {
  readonly reportedText: string;
  readonly source: AllergyReportSource;
  readonly reportedAt: Date;
  readonly status: AllergyReportStatus;
  readonly reviewedByName: string | null;
  readonly reviewedAt: Date | null;
  readonly dismissReason: string | null;
  /** Substances of the allergies a confirmation created. */
  readonly confirmedSubstances: readonly string[];
}

/** Every report of the patient, oldest first, with the reviewer and the allergies it became. */
export async function loadExportAllergyReports(
  tx: TenantTx,
  patientId: string,
): Promise<readonly ExportAllergyReportItem[]> {
  const rows = await tx
    .select({
      reportedText: patientAllergyReports.reportedText,
      source: patientAllergyReports.source,
      reportedAt: patientAllergyReports.reportedAt,
      status: patientAllergyReports.status,
      reviewedByName: users.fullName,
      reviewedAt: patientAllergyReports.reviewedAt,
      dismissReason: patientAllergyReports.dismissReason,
      confirmedAllergyIds: patientAllergyReports.confirmedAllergyIds,
    })
    .from(patientAllergyReports)
    .leftJoin(professionals, eq(patientAllergyReports.reviewedByProfessionalId, professionals.id))
    .leftJoin(users, eq(professionals.userId, users.id))
    .where(eq(patientAllergyReports.patientId, patientId))
    .orderBy(asc(patientAllergyReports.reportedAt), asc(patientAllergyReports.id));

  const confirmedIds = rows.flatMap((row) => row.confirmedAllergyIds ?? []);
  const substanceById = new Map<string, string>();
  if (confirmedIds.length > 0) {
    const allergyRows = await tx
      .select({ id: patientAllergies.id, substance: patientAllergies.substance })
      .from(patientAllergies)
      .where(inArray(patientAllergies.id, confirmedIds));
    for (const row of allergyRows) {
      substanceById.set(row.id, row.substance);
    }
  }

  return rows.map(({ confirmedAllergyIds, ...row }) => ({
    ...row,
    confirmedSubstances: (confirmedAllergyIds ?? []).flatMap((id) => substanceById.get(id) ?? []),
  }));
}

/** The pt-BR header and detail line of one report in the export PDF. */
export function describeExportAllergyReport(report: ExportAllergyReportItem): {
  readonly header: string;
  readonly detail: string;
} {
  const details = [
    `Relatada em ${formatDateTimeBahiaPtBr(report.reportedAt)} (${REPORT_SOURCE_PT[report.source]})`,
  ];
  if (report.reviewedAt !== null) {
    details.push(
      `Revisada por ${report.reviewedByName ?? "profissional não identificado"} em ${formatDateTimeBahiaPtBr(report.reviewedAt)}`,
    );
  }
  if (report.confirmedSubstances.length > 0) {
    details.push(`Registrada como: ${report.confirmedSubstances.join(", ")}`);
  }
  if (report.dismissReason !== null) {
    details.push(`Motivo do descarte: ${report.dismissReason}`);
  }
  return {
    header: `• ${report.reportedText} [Status: ${REPORT_STATUS_PT[report.status]}]`,
    detail: `  ${details.join("  |  ")}`,
  };
}
