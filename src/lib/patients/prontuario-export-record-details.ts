import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { attachments, clinicalRecordImages } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";
import { specialtyPayloadLinesPtBr } from "@/lib/clinical/specialty-payload-text";

/**
 * The parts of a signed record the integral export prints besides SOAP: vital signs, the
 * structured specialty form (spec 04 moves much signed content there: prick test, USG
 * measurements and classifications, Gineco and Pediatria fields) and the record's files. The
 * LGPD Art. 18 export must carry the whole signed record.
 */

/** A file of a signed record: a report image (with its caption) or an encounter attachment. */
export interface ExportRecordFile {
  readonly fileName: string;
  readonly caption: string | null;
}

/** Whatever the export needs of a signed record to print its details. */
export interface ExportRecordDetailsSource {
  readonly vitalSigns: Record<string, unknown> | null;
  readonly specialtyPayload: Record<string, unknown>;
  readonly files: readonly ExportRecordFile[];
}

/**
 * The files of each signed record, keyed by record id: the attachments linked to the record
 * (report images first, in the report's order) and the ultrasound files attached to its
 * encounter before the record existed, which the pre-spec-04 USG form allowed.
 */
export async function loadExportRecordFiles(
  tx: TenantTx,
  records: readonly { readonly id: string; readonly encounterId: string }[],
): Promise<ReadonlyMap<string, readonly ExportRecordFile[]>> {
  const filesByRecordId = new Map<string, ExportRecordFile[]>();
  if (records.length === 0) {
    return filesByRecordId;
  }
  const recordIdByEncounterId = new Map(records.map((record) => [record.encounterId, record.id]));
  const rows = await tx
    .select({
      clinicalRecordId: attachments.clinicalRecordId,
      encounterId: attachments.encounterId,
      fileName: attachments.fileName,
      caption: clinicalRecordImages.caption,
    })
    .from(attachments)
    .leftJoin(clinicalRecordImages, eq(clinicalRecordImages.attachmentId, attachments.id))
    .where(
      or(
        inArray(
          attachments.clinicalRecordId,
          records.map((record) => record.id),
        ),
        and(
          isNull(attachments.clinicalRecordId),
          eq(attachments.category, "ULTRASOUND_IMAGE"),
          inArray(attachments.encounterId, [...recordIdByEncounterId.keys()]),
        ),
      ),
    )
    .orderBy(
      sql`${clinicalRecordImages.position} ASC NULLS LAST`,
      asc(attachments.createdAt),
      asc(attachments.id),
    );

  for (const row of rows) {
    const recordId =
      row.clinicalRecordId ??
      (row.encounterId === null ? undefined : recordIdByEncounterId.get(row.encounterId));
    if (recordId === undefined) {
      continue;
    }
    const list = filesByRecordId.get(recordId) ?? [];
    list.push({ fileName: row.fileName, caption: row.caption });
    filesByRecordId.set(recordId, list);
  }
  return filesByRecordId;
}

function formatVitalSignsSummary(vitalSigns: Record<string, unknown> | null): string | null {
  if (vitalSigns === null) {
    return null;
  }
  const parts: string[] = [];
  const readNum = (key: string): number | null => {
    const val = vitalSigns[key];
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  };

  const sbp = readNum("systolicBpMmHg") ?? readNum("systolicBp");
  const dbp = readNum("diastolicBpMmHg") ?? readNum("diastolicBp");
  if (sbp !== null && dbp !== null) {
    parts.push(`PA: ${sbp}x${dbp} mmHg`);
  }
  const hr = readNum("heartRateBpm") ?? readNum("heartRate");
  if (hr !== null) {
    parts.push(`FC: ${hr} bpm`);
  }
  const rr = readNum("respiratoryRateRpm") ?? readNum("respiratoryRate");
  if (rr !== null) {
    parts.push(`FR: ${rr} irpm`);
  }
  const temp = readNum("temperatureC") ?? readNum("temperature");
  if (temp !== null) {
    parts.push(`Temp: ${temp.toFixed(1)} °C`);
  }
  const spo2 = readNum("spo2Pct") ?? readNum("spo2");
  if (spo2 !== null) {
    parts.push(`SpO2: ${spo2}%`);
  }
  const weight = readNum("weightKg") ?? readNum("weight");
  if (weight !== null) {
    parts.push(`Peso: ${weight} kg`);
  }
  const height = readNum("heightCm") ?? readNum("height");
  if (height !== null) {
    parts.push(`Altura: ${height} cm`);
  }
  const bmi = readNum("bmi");
  if (bmi !== null) {
    parts.push(`IMC: ${bmi.toFixed(1)} kg/m²`);
  }
  const glucose = readNum("bloodGlucoseMgDl") ?? readNum("glucose");
  if (glucose !== null) {
    parts.push(`Glicemia: ${glucose} mg/dL`);
  }

  return parts.length > 0 ? parts.join("  |  ") : null;
}

/** The structured form's filled fields as pt-BR lines; a payload no version reads says so instead of vanishing. */
function specialtyFormLines(rawPayload: Record<string, unknown>): string[] {
  const parsed = specialtyPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return [
      "Formulário da especialidade: conteúdo em formato não reconhecido (consulte o prontuário original).",
    ];
  }
  const lines = specialtyPayloadLinesPtBr(parsed.data);
  return lines.length === 0
    ? []
    : ["Formulário da especialidade:", ...lines.map((line) => `  ${line}`)];
}

function fileLines(files: readonly ExportRecordFile[]): string[] {
  if (files.length === 0) {
    return [];
  }
  return [
    "Imagens e anexos do atendimento:",
    ...files.map(
      (file) => `  - ${file.fileName}${file.caption === null ? "" : ` (${file.caption})`}`,
    ),
  ];
}

/** The detail lines of one signed record, printed between its codes and its SOAP. */
export function exportRecordDetailLinesPtBr(record: ExportRecordDetailsSource): string[] {
  const vitals = formatVitalSignsSummary(record.vitalSigns);
  return [
    ...(vitals === null ? [] : [`Sinais Vitais: ${vitals}`]),
    ...specialtyFormLines(record.specialtyPayload),
    ...fileLines(record.files),
  ];
}
