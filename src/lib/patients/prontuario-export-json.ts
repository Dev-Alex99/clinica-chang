import { createHash } from "node:crypto";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  assertDoctorIntegralExportAccess,
  formatBahiaDateCompact,
  formatCouncilRegistration,
  loadIntegralProntuarioSnapshot,
  resolveExportActorRole,
} from "./prontuario-export-data";

export const PRONTUARIO_JSON_SCHEMA_VERSION = "1.0" as const;

export interface IntegralProntuarioJsonExportResult {
  readonly payload: IntegralProntuarioJsonPayload;
  readonly jsonString: string;
  readonly filename: string;
}

export interface IntegralProntuarioJsonPayload {
  readonly schemaVersion: typeof PRONTUARIO_JSON_SCHEMA_VERSION;
  readonly exportedAt: string;
  readonly legalBasis: "LGPD_ART_18_V_PORTABILITY";
  readonly segregationNotice: string;
  readonly clinic: {
    readonly name: string;
    readonly legalName: string;
    readonly cnpj: string | null;
    readonly cnes: string | null;
    readonly address: string;
    readonly city: string;
    readonly phone: string | null;
    readonly email: string | null;
  };
  readonly exportingProfessional: {
    readonly fullName: string;
    readonly signatureTitlePt: string;
    readonly council: string;
    readonly rqeNumber: string | null;
  } | null;
  readonly patient: {
    readonly id: string;
    readonly fullName: string;
    readonly socialName: string | null;
    readonly cpf: string | null;
    readonly cns: string | null;
    readonly birthDate: string;
    readonly biologicalSex: string;
    readonly genderIdentity: string | null;
    readonly raceColor: string;
    readonly motherName: string | null;
    readonly phone: string;
    readonly phoneIsWhatsapp: boolean;
    readonly email: string | null;
    readonly maritalStatus: string | null;
    readonly occupation: string | null;
    readonly address: {
      readonly street: string | null;
      readonly number: string | null;
      readonly complement: string | null;
      readonly neighborhood: string | null;
      readonly city: string | null;
      readonly uf: string | null;
      readonly cep: string | null;
    };
    readonly guardian: {
      readonly name: string | null;
      readonly relationship: string | null;
      readonly cpf: string | null;
    } | null;
    readonly emergencyContact: {
      readonly name: string | null;
      readonly phone: string | null;
    } | null;
  };
  readonly allergies: readonly {
    readonly id: string;
    readonly substance: string;
    readonly category: string;
    readonly severity: string;
    readonly status: string;
    readonly verification: string;
    readonly reaction: string | null;
    readonly recordedAt: string;
  }[];
  readonly allergyReports: readonly {
    readonly reportedText: string;
    readonly source: string;
    readonly reportedAt: string;
    readonly status: string;
    readonly reviewedByName: string | null;
    readonly reviewedAt: string | null;
    readonly dismissReason: string | null;
    readonly confirmedSubstances: readonly string[];
  }[];
  readonly conditions: readonly {
    readonly id: string;
    readonly description: string;
    readonly cid10Code: string | null;
    readonly ciap2Code: string | null;
    readonly clinicalStatus: string;
    readonly onsetDate: string | null;
    readonly notes: string | null;
    readonly createdAt: string;
  }[];
  readonly medications: readonly {
    readonly id: string;
    readonly medicationName: string;
    readonly dosage: string | null;
    readonly frequency: string | null;
    readonly route: string | null;
    readonly isActive: boolean;
    readonly isContinuous: boolean;
    readonly startedAt: string | null;
    readonly stoppedAt: string | null;
    readonly notes: string | null;
  }[];
  readonly encounters: readonly {
    readonly clinicalRecordId: string;
    readonly encounterId: string;
    readonly specialtyNamePt: string;
    readonly signedAt: string | null;
    readonly createdAt: string;
    readonly contentHash: string | null;
    readonly professional: {
      readonly fullName: string;
      readonly signatureTitlePt: string;
      readonly council: string;
      readonly rqeNumber: string | null;
    };
    readonly codes: {
      readonly primaryCid10: string | null;
      readonly secondaryCid10: readonly string[];
      readonly ciap2: readonly string[];
    };
    readonly soap: {
      readonly subjective: string | null;
      readonly objective: string | null;
      readonly assessment: string | null;
      readonly plan: string | null;
    };
    readonly vitalSigns: Record<string, unknown> | null;
    readonly specialtyPayload: Record<string, unknown>;
    readonly files: readonly {
      readonly fileName: string;
      readonly caption: string | null;
    }[];
    readonly addendums: readonly {
      readonly id: string;
      readonly reason: string;
      readonly content: string;
      readonly createdAt: string;
      readonly author: {
        readonly fullName: string;
        readonly council: string;
      };
    }[];
  }[];
  readonly observations: readonly {
    readonly id: string;
    readonly encounterId: string | null;
    readonly clinicalRecordId: string | null;
    readonly examOrderId: string | null;
    readonly code: string;
    readonly loinc: string | null;
    readonly displayPt: string;
    readonly category: string;
    readonly value: number | null;
    readonly valueText: string | null;
    readonly valueCode: string | null;
    readonly valueDate: string | null;
    readonly unit: string;
    readonly referenceLow: number | null;
    readonly referenceHigh: number | null;
    readonly referenceText: string | null;
    readonly interpretation: string | null;
    readonly qualifier: string | null;
    readonly measuredAt: string;
    readonly source: string;
  }[];
  readonly examOrders: readonly {
    readonly id: string;
    readonly examName: string;
    readonly examCategory: string | null;
    readonly clinicalIndication: string | null;
    readonly status: string;
    readonly resultSummary: string | null;
    readonly resultClassification: string | null;
    readonly resultDate: string | null;
    readonly createdAt: string;
    readonly reviewedAt: string | null;
    readonly reviewedByName: string | null;
    readonly requestedByName: string;
    readonly attachmentFileName: string | null;
    readonly hasCriticalValues: boolean;
  }[];
  readonly documents: readonly {
    readonly id: string;
    readonly documentType: string;
    readonly titlePt: string;
    readonly verificationCode: string;
    readonly issuedAt: string;
    readonly revokedAt: string | null;
    readonly revocationReason: string | null;
    readonly professionalName: string;
    readonly council: string;
  }[];
}

/**
 * Exports the patient's structured medical record as JSON for LGPD Art. 18, V portability.
 *
 * Security & Compliance Invariants:
 * - Identical active-CRM `DOCTOR`-only RBAC + `openPatientChart` guard as the integral PDF export.
 * - Explicitly denies `ADMIN`-only, `SECRETARY`, and `PSYCHOLOGIST`-only (403 + `ACCESS_DENIED`).
 * - Strictly excludes `psychology_records`, `psychology_record_addendums`, draft clinical records,
 *   and `PSYCHOLOGY_DECLARATION` documents (CFP Res. 01/2009 & 06/2019).
 * - Audits `PATIENT_RECORD_EXPORTED` atomically with `format: "json"` in metadata.
 */
export async function exportPatientIntegralProntuarioJson(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<IntegralProntuarioJsonExportResult> {
  const patientId = await assertDoctorIntegralExportAccess({
    scope,
    actor,
    rawPatientId,
    format: "json",
    clientMeta,
  });
  const exportedAt = new Date();

  return scope.run(async (tx) => {
    const snapshot = await loadIntegralProntuarioSnapshot(tx, actor, patientId, {
      includeObservations: true,
    });

    const payload: IntegralProntuarioJsonPayload = {
      schemaVersion: PRONTUARIO_JSON_SCHEMA_VERSION,
      exportedAt: exportedAt.toISOString(),
      legalBasis: "LGPD_ART_18_V_PORTABILITY",
      segregationNotice:
        "Registros psicológicos são mantidos em sigilo segregado (Resolução CFP nº 01/2009) e não compõem esta exportação médica.",
      clinic: {
        name: snapshot.clinic.name,
        legalName: snapshot.clinic.legalName,
        cnpj: snapshot.clinic.cnpj.length > 0 ? snapshot.clinic.cnpj : null,
        cnes: snapshot.clinic.cnes ?? null,
        address: snapshot.clinic.address,
        city: snapshot.clinic.city,
        phone: snapshot.clinic.phone ?? null,
        email: snapshot.clinic.email ?? null,
      },
      exportingProfessional:
        snapshot.exportingDoctor === null
          ? null
          : {
              fullName: snapshot.exportingDoctor.fullName,
              signatureTitlePt: snapshot.exportingDoctor.signatureTitlePt,
              council: formatCouncilRegistration(
                snapshot.exportingDoctor.councilType,
                snapshot.exportingDoctor.councilNumber,
                snapshot.exportingDoctor.councilUf,
              ),
              rqeNumber: snapshot.exportingDoctor.rqeNumber,
            },
      patient: {
        id: snapshot.patient.id,
        fullName: snapshot.patient.fullName,
        socialName: snapshot.patient.socialName,
        cpf: snapshot.patient.cpf,
        cns: snapshot.patient.cns,
        birthDate: snapshot.patient.birthDate,
        biologicalSex: snapshot.patient.biologicalSex,
        genderIdentity: snapshot.patient.genderIdentity,
        raceColor: snapshot.patient.raceColor,
        motherName: snapshot.patient.motherName,
        phone: snapshot.patient.phone,
        phoneIsWhatsapp: snapshot.patient.phoneIsWhatsapp,
        email: snapshot.patient.email,
        maritalStatus: snapshot.patient.maritalStatus,
        occupation: snapshot.patient.occupation,
        address: {
          street: snapshot.patient.addressStreet,
          number: snapshot.patient.addressNumber,
          complement: snapshot.patient.addressComplement,
          neighborhood: snapshot.patient.addressNeighborhood,
          city: snapshot.patient.addressCity,
          uf: snapshot.patient.addressUf,
          cep: snapshot.patient.addressCep,
        },
        guardian:
          snapshot.patient.guardianName !== null && snapshot.patient.guardianName.trim().length > 0
            ? {
                name: snapshot.patient.guardianName,
                relationship: snapshot.patient.guardianRelationship,
                cpf: snapshot.patient.guardianCpf,
              }
            : null,
        emergencyContact:
          snapshot.patient.emergencyContactName !== null &&
          snapshot.patient.emergencyContactName.trim().length > 0
            ? {
                name: snapshot.patient.emergencyContactName,
                phone: snapshot.patient.emergencyContactPhone,
              }
            : null,
      },
      allergies: snapshot.allergies.map((allergy) => ({
        id: allergy.id,
        substance: allergy.substance,
        category: allergy.category,
        severity: allergy.severity,
        status: allergy.status,
        verification: allergy.verification,
        reaction: allergy.reaction,
        recordedAt: allergy.recordedAt.toISOString(),
      })),
      allergyReports: snapshot.allergyReports.map((report) => ({
        reportedText: report.reportedText,
        source: report.source,
        reportedAt: report.reportedAt.toISOString(),
        status: report.status,
        reviewedByName: report.reviewedByName,
        reviewedAt: report.reviewedAt?.toISOString() ?? null,
        dismissReason: report.dismissReason,
        confirmedSubstances: report.confirmedSubstances,
      })),
      conditions: snapshot.conditions.map((condition) => ({
        id: condition.id,
        description: condition.description,
        cid10Code: condition.cid10Code,
        ciap2Code: condition.ciap2Code,
        clinicalStatus: condition.clinicalStatus,
        onsetDate: condition.onsetDate,
        notes: condition.notes,
        createdAt: condition.createdAt.toISOString(),
      })),
      medications: snapshot.medications.map((med) => ({
        id: med.id,
        medicationName: med.medicationName,
        dosage: med.dosage,
        frequency: med.frequency,
        route: med.route,
        isActive: med.isActive,
        isContinuous: med.isContinuous,
        startedAt: med.startedAt,
        stoppedAt: med.stoppedAt,
        notes: med.notes,
      })),
      encounters: snapshot.signedRecords.map((rec) => ({
        clinicalRecordId: rec.id,
        encounterId: rec.encounterId,
        specialtyNamePt: rec.specialtyNamePt,
        signedAt: rec.signedAt?.toISOString() ?? null,
        createdAt: rec.createdAt.toISOString(),
        contentHash: rec.contentHash,
        professional: {
          fullName: rec.professional.fullName,
          signatureTitlePt: rec.professional.signatureTitlePt,
          council: formatCouncilRegistration(
            rec.professional.councilType,
            rec.professional.councilNumber,
            rec.professional.councilUf,
          ),
          rqeNumber: rec.professional.rqeNumber,
        },
        codes: {
          primaryCid10: rec.primaryCid10Code,
          secondaryCid10: rec.secondaryCid10Codes,
          ciap2: rec.ciap2Codes,
        },
        soap: {
          subjective: rec.subjective,
          objective: rec.objective,
          assessment: rec.assessment,
          plan: rec.plan,
        },
        vitalSigns: rec.vitalSigns,
        specialtyPayload: rec.specialtyPayload,
        files: rec.files,
        addendums: rec.addendums.map((addendum) => ({
          id: addendum.id,
          reason: addendum.reason,
          content: addendum.content,
          createdAt: addendum.createdAt.toISOString(),
          author: {
            fullName: addendum.author.fullName,
            council: formatCouncilRegistration(
              addendum.author.councilType,
              addendum.author.councilNumber,
              addendum.author.councilUf,
            ),
          },
        })),
      })),
      observations: snapshot.observations.map((obs) => ({
        id: obs.id,
        encounterId: obs.encounterId,
        clinicalRecordId: obs.clinicalRecordId,
        examOrderId: obs.examOrderId,
        code: obs.code,
        loinc: obs.loinc,
        displayPt: obs.displayPt,
        category: obs.category,
        value: obs.value,
        valueText: obs.valueText,
        valueCode: obs.valueCode,
        valueDate: obs.valueDate,
        unit: obs.unit,
        referenceLow: obs.referenceLow,
        referenceHigh: obs.referenceHigh,
        referenceText: obs.referenceText,
        interpretation: obs.interpretation,
        qualifier: obs.qualifier,
        measuredAt: obs.measuredAt.toISOString(),
        source: obs.source,
      })),
      examOrders: snapshot.examOrders.map((exam) => ({
        id: exam.id,
        examName: exam.examName,
        examCategory: exam.examCategory,
        clinicalIndication: exam.clinicalIndication,
        status: exam.status,
        resultSummary: exam.resultSummary,
        resultClassification: exam.resultClassification,
        resultDate: exam.resultDate,
        createdAt: exam.createdAt.toISOString(),
        reviewedAt: exam.reviewedAt?.toISOString() ?? null,
        reviewedByName: exam.reviewedByName,
        requestedByName: exam.requestedByName,
        attachmentFileName: exam.attachmentFileName,
        hasCriticalValues: exam.hasCriticalValues,
      })),
      documents: snapshot.documents.map((doc) => ({
        id: doc.id,
        documentType: doc.documentType,
        titlePt: doc.titlePt,
        verificationCode: doc.verificationCode,
        issuedAt: doc.issuedAt.toISOString(),
        revokedAt: doc.revokedAt?.toISOString() ?? null,
        revocationReason: doc.revocationReason,
        professionalName: doc.professionalName,
        council: doc.councilLine,
      })),
    };

    const jsonString = JSON.stringify(payload, null, 2);
    const payloadSha256 = createHash("sha256").update(jsonString).digest("hex");
    const totalAddendums = snapshot.signedRecords.reduce(
      (acc, rec) => acc + rec.addendums.length,
      0,
    );

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveExportActorRole(actor),
      action: "PATIENT_RECORD_EXPORTED",
      resourceType: "patient_integral_record",
      resourceId: snapshot.patient.id,
      patientId: snapshot.patient.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        format: "json",
        exportFormat: "JSON",
        schemaVersion: PRONTUARIO_JSON_SCHEMA_VERSION,
        legalBasis: "LGPD_ART_18_V_PORTABILITY",
        excludedPsychologyRecords: true,
        allergiesCount: snapshot.allergies.length,
        allergyReportsCount: snapshot.allergyReports.length,
        conditionsCount: snapshot.conditions.length,
        medicationsCount: snapshot.medications.length,
        signedRecordsCount: snapshot.signedRecords.length,
        addendumsCount: totalAddendums,
        observationsCount: snapshot.observations.length,
        examOrdersCount: snapshot.examOrders.length,
        documentsCount: snapshot.documents.length,
        payloadSha256,
      },
    });

    const dateCompact = formatBahiaDateCompact(exportedAt);
    const safeIdPrefix = snapshot.patient.id.replace(/[^a-f0-9-]/gi, "").slice(0, 8);
    const filename = `prontuario-integral-${safeIdPrefix}-${dateCompact}.json`;

    return { payload, jsonString, filename };
  });
}
