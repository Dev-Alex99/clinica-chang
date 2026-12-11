import type { AuditAction } from "../lib/audit/audit-actions";
import type { AuditResourceType } from "../lib/audit/audit-resource-types";
import { computeSha256Hex, encryptPsychologyPayload } from "../lib/psychology/crypto";
import {
  auditLogs,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  psychologyRecords,
} from "./schema";
import type { NewAuditLog } from "./schema";
import { DEMO_IDS, bahiaTimestamp } from "./seed-demo-ids";
import type { DemoActors, DemoDates } from "./seed-demo-ids";
import type { TenantTx } from "./tenant-scope";

/**
 * Signed clinical records, an addendum, a prescription, an encrypted psychology record and the
 * audit trail that goes with them.
 */
export async function seedDemoRecords(
  db: TenantTx,
  actors: DemoActors,
  dates: DemoDates,
): Promise<void> {
  const {
    secretaryUserId,
    drCarlosUserId,
    draBeatrizUserId,
    drCarlosProfId,
    draBeatrizProfId,
    specGeneralId,
  } = actors;
  const { todayBa, hist14DaysAgoBa, hist7DaysAgoBa } = dates;

  // 6. Signed Clinical Records (Today's Marcos Vinícius + Historical Antônio Carlos)
  const marcosVitals = {
    bpSystolic: 128,
    bpDiastolic: 82,
    heartRate: 72,
    temperatureC: 36.5,
    spo2: 98,
    weightKg: 79.4,
    heightCm: 176,
  };
  const marcosPayload = {
    specialty: "CLINICA_GERAL" as const,
    schemaVersion: 1 as const,
    vitals: marcosVitals,
    physicalExam:
      "Bom estado geral, corado, hidratado, acianótico. Ausculta cardíaca com RCR em 2T, BNF sem sopros. Ausculta pulmonar com MV presente bilateralmente sem ruídos adventícios. Abdome plano, flácido, indolor à palpação.",
    followUpDays: 90,
  };
  const marcosSubjective =
    "Paciente comparece para consulta de retorno da hipertensão arterial sistêmica. Refere adesão regular ao tratamento, boa disposição, sem cefaleia, dor torácica ou dispneia. Realiza caminhadas 4x por semana na orla de Ondina.";
  const marcosObjective =
    "PA 128x82 mmHg (MSE sentado), FC 72 bpm, SpO2 98%, peso 79,4 kg. Exames laboratoriais recentes: glicemia de jejum 92 mg/dL, creatinina 0,9 mg/dL, potássio 4,3 mEq/L, LDL 108 mg/dL.";
  const marcosAssessment =
    "Hipertensão arterial sistêmica essencial (CID-10 I10) adequadamente controlada em monoterapia.";
  const marcosPlan =
    "Manter Losartana Potássica 50 mg 1 comprimido ao dia pela manhã. Reforçadas orientações de dieta hipossódica e atividade física regular. Emitido receituário de uso contínuo e retorno programado em 90 dias.";
  const marcosSignedAt = bahiaTimestamp(todayBa, "08:25");
  const marcosHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      encounterId: DEMO_IDS.encounters.todayMarcosFinished,
      subjective: marcosSubjective,
      objective: marcosObjective,
      assessment: marcosAssessment,
      plan: marcosPlan,
      primaryCid10Code: "I10",
      specialtyPayload: marcosPayload,
    }),
  );

  const antonioVitals = {
    bpSystolic: 138,
    bpDiastolic: 84,
    heartRate: 68,
    temperatureC: 36.3,
    spo2: 97,
    weightKg: 71.2,
    heightCm: 169,
  };
  const antonioPayload = {
    specialty: "CLINICA_GERAL" as const,
    schemaVersion: 1 as const,
    vitals: antonioVitals,
    physicalExam:
      "Idoso lúcido, orientado, eupneico em ar ambiente. Ausculta cardíaca regular em 2T sem sopros audíveis. Membros inferiores sem edema ou empastamento de panturrilhas.",
    followUpDays: 14,
  };
  const antonioSubjective =
    "Paciente de 82 anos acompanhado pela filha para revisão pressórica. Nega tonturas, síncope ou dispneia aos esforços habituais. Relata alergia conhecida a Penicilina.";
  const antonioObjective =
    "PA 138x84 mmHg, FC 68 bpm, SpO2 97%, peso 71,2 kg. Sem hipotensão ortostática aferida em consultório.";
  const antonioAssessment =
    "Hipertensão essencial (I10) em controle satisfatório para faixa etária (80+).";
  const antonioPlan =
    "Mantida terapia atual (Losartana 50 mg + Anlodipino 5 mg). Solicitada ultrassonografia de vias urinárias e retorno em 14 dias com mapa residencial de PA.";
  const antonioSignedAt = bahiaTimestamp(hist14DaysAgoBa, "10:27");
  const antonioHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.clinicalRecords.histAntonioSigned,
      encounterId: DEMO_IDS.encounters.histAntonioFinished,
      subjective: antonioSubjective,
      objective: antonioObjective,
      assessment: antonioAssessment,
      plan: antonioPlan,
      primaryCid10Code: "I10",
      specialtyPayload: antonioPayload,
    }),
  );

  await db
    .insert(clinicalRecords)
    .values([
      {
        id: DEMO_IDS.clinicalRecords.todayMarcosSigned,
        encounterId: DEMO_IDS.encounters.todayMarcosFinished,
        patientId: DEMO_IDS.patients.marcosVinicius,
        professionalId: drCarlosProfId,
        specialtyId: specGeneralId,
        subjective: marcosSubjective,
        objective: marcosObjective,
        assessment: marcosAssessment,
        plan: marcosPlan,
        vitalSigns: marcosVitals,
        primaryCid10Code: "I10",
        secondaryCid10Codes: ["Z00.0"],
        ciap2Codes: ["K86"],
        schemaVersion: "general_medicine_v1",
        specialtyPayload: marcosPayload,
        status: "SIGNED",
        signedAt: marcosSignedAt,
        contentHash: marcosHash,
        createdAt: bahiaTimestamp(todayBa, "08:05"),
        updatedAt: marcosSignedAt,
      },
      {
        id: DEMO_IDS.clinicalRecords.histAntonioSigned,
        encounterId: DEMO_IDS.encounters.histAntonioFinished,
        patientId: DEMO_IDS.patients.antonioCarlos,
        professionalId: drCarlosProfId,
        specialtyId: specGeneralId,
        subjective: antonioSubjective,
        objective: antonioObjective,
        assessment: antonioAssessment,
        plan: antonioPlan,
        vitalSigns: antonioVitals,
        primaryCid10Code: "I10",
        secondaryCid10Codes: [],
        ciap2Codes: ["K86"],
        schemaVersion: "general_medicine_v1",
        specialtyPayload: antonioPayload,
        status: "SIGNED",
        signedAt: antonioSignedAt,
        contentHash: antonioHash,
        createdAt: bahiaTimestamp(hist14DaysAgoBa, "10:05"),
        updatedAt: antonioSignedAt,
      },
    ])
    .onConflictDoNothing();

  // 7. Clinical Record Addendum (Today's Marcos Vinícius signed record)
  const addendumReason = "Complementação de orientação sobre MRPA";
  const addendumContent =
    "Paciente orientou-se na recepção quanto ao registro de Monitorização Residencial da Pressão Arterial (MRPA) por 5 dias antes do retorno em 90 dias, trazendo as aferições matinais e noturnas.";
  const addendumHash = computeSha256Hex(
    JSON.stringify({
      clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      authorProfessionalId: drCarlosProfId,
      reason: addendumReason,
      content: addendumContent,
    }),
  );

  await db
    .insert(clinicalRecordAddendums)
    .values({
      id: DEMO_IDS.addendums.todayMarcosAddendum,
      clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      authorProfessionalId: drCarlosProfId,
      reason: addendumReason,
      content: addendumContent,
      contentHash: addendumHash,
      createdAt: bahiaTimestamp(todayBa, "08:28"),
    })
    .onConflictDoNothing();

  // 8. Clinical Document (Receituário PDF ready to open for today's finished encounter)
  const prescriptionPayload = {
    schemaVersion: 1 as const,
    title: "Receituário de Uso Contínuo",
    body: "Uso oral contínuo conforme orientação médica. Não interromper o uso sem avaliação prévia.",
    releasedForReception: true,
    items: [
      {
        medication: "Losartana Potássica 50 mg",
        dosage: "1 comprimido",
        frequency: "1x ao dia (pela manhã)",
        duration: "Uso contínuo (90 dias)",
        instructions: "Tomar sempre no mesmo horário, com ou sem alimentos.",
      },
    ],
    observations:
      "Manter dieta com baixo teor de sódio, hidratação adequada e prática regular de atividade física.",
  };

  await db
    .insert(clinicalDocuments)
    .values({
      id: DEMO_IDS.clinicalDocuments.todayMarcosPrescription,
      encounterId: DEMO_IDS.encounters.todayMarcosFinished,
      patientId: DEMO_IDS.patients.marcosVinicius,
      professionalId: drCarlosProfId,
      documentType: "PRESCRIPTION",
      payload: prescriptionPayload,
      verificationCode: "CC-DEMO-2026-RX01",
      pdfSha256: null,
      issuedAt: bahiaTimestamp(todayBa, "08:26"),
    })
    .onConflictDoNothing();

  // 9. Historical Encrypted Psychology Record (Lucas Almeida, 7 days ago, AES-256-GCM)
  const psychologySessionPayload = {
    schemaVersion: 1 as const,
    sessionNumber: 3,
    demandOrComplaint:
      "Ansiedade antecipatória relacionada a transições profissionais e busca por maior assertividade no ambiente de trabalho.",
    sessionEvolution:
      "Paciente compareceu pontualmente à sessão 3. Relatou semana mais estável após aplicar o registro de pensamentos automáticos combinado na sessão anterior. Conseguiu estabelecer limites saudáveis em duas demandas profissionais sem elevação intensa de sintomas ansiosos. Discurso organizado, afeto congruente e boa vinculação terapêutica.",
    therapeuticPlan:
      "Psicoterapia semanal com abordagem cognitivo-comportamental focada em regulação emocional, reestruturação cognitiva e treino de habilidades sociais.",
    interventions:
      "Revisão do diário de pensamentos automáticos, psicoeducação sobre ciclo da ansiedade antecipatória e ensaio comportamental de comunicação assertiva.",
    riskAssessment:
      "Sem ideação suicida ou sinais de autoagressão. Rede de apoio familiar preservada.",
    nextSessionFocus:
      "Aprofundar estratégias de manejo de sobrecarga e avaliar resposta ao treino de assertividade na rotina profissional.",
  };
  const encryptedPsychology = encryptPsychologyPayload(JSON.stringify(psychologySessionPayload));
  const psychologySignedAt = bahiaTimestamp(hist7DaysAgoBa, "09:20");
  const psychologyHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.psychologyRecords.histLucasSigned,
      encounterId: DEMO_IDS.encounters.histLucasFinished,
      sessionNumber: 3,
      payload: psychologySessionPayload,
    }),
  );

  await db
    .insert(psychologyRecords)
    .values({
      id: DEMO_IDS.psychologyRecords.histLucasSigned,
      encounterId: DEMO_IDS.encounters.histLucasFinished,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      psychologistId: draBeatrizProfId,
      sessionNumber: 3,
      encryptedPayload: encryptedPsychology.ciphertext,
      encryptionIv: encryptedPsychology.iv,
      encryptionAuthTag: encryptedPsychology.authTag,
      encryptionKeyId: encryptedPsychology.keyId,
      multidisciplinarySummary:
        "Paciente em acompanhamento psicoterapêutico semanal regular, boa adesão ao processo e evolução clínica favorável.",
      status: "SIGNED",
      signedAt: psychologySignedAt,
      contentHash: psychologyHash,
      createdAt: bahiaTimestamp(hist7DaysAgoBa, "08:35"),
      updatedAt: psychologySignedAt,
    })
    .onConflictDoNothing();

  // 10. Audit Logs (Append-only LGPD trail for /admin Registro de Atividades)
  await db
    .insert(auditLogs)
    .values([
      {
        id: DEMO_IDS.auditLogs.patientCreated,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "PATIENT_CREATED",
        resourceType: "patient",
        resourceId: DEMO_IDS.patients.mariaClara,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { source: "dev_seed", city: "Salvador-BA" },
        createdAt: bahiaTimestamp(hist14DaysAgoBa, "09:30"),
      },
      {
        id: DEMO_IDS.auditLogs.psychologyRecordSigned,
        actorId: draBeatrizUserId,
        actorRole: "PSYCHOLOGIST",
        action: "PSYCHOLOGY_RECORD_SIGNED",
        resourceType: "psychology_record",
        resourceId: DEMO_IDS.psychologyRecords.histLucasSigned,
        patientId: DEMO_IDS.patients.lucasAlmeida,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { sessionNumber: 3, encryptionKeyId: encryptedPsychology.keyId },
        createdAt: psychologySignedAt,
      },
      {
        id: DEMO_IDS.auditLogs.appointmentCreated,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "APPOINTMENT_CREATE",
        resourceType: "appointment",
        resourceId: DEMO_IDS.appointments.todayMariaCheckedIn,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { specialty: "GENERAL_MEDICINE" },
        createdAt: bahiaTimestamp(todayBa, "07:45"),
      },
      {
        id: DEMO_IDS.auditLogs.encounterCheckedIn,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "ENCOUNTER_CHECK_IN",
        resourceType: "encounter",
        resourceId: DEMO_IDS.encounters.todayCamilaWaitingPriority,
        patientId: DEMO_IDS.patients.camilaRibeiro,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { queueNumber: "US-001", priorityLevel: "PRIORITY_LEGAL" },
        createdAt: bahiaTimestamp(todayBa, "08:48"),
      },
      {
        id: DEMO_IDS.auditLogs.allergyRecorded,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "PATIENT_ALLERGY_CREATED",
        resourceType: "patient_allergy",
        resourceId: DEMO_IDS.allergies.mariaDipirona,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { category: "MEDICATION", severity: "SEVERE" },
        createdAt: bahiaTimestamp(todayBa, "08:10"),
      },
      {
        id: DEMO_IDS.auditLogs.clinicalRecordSigned,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "CLINICAL_RECORD_SIGNED",
        resourceType: "clinical_record",
        resourceId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { schemaVersion: "general_medicine_v1", primaryCid10Code: "I10" },
        createdAt: marcosSignedAt,
      },
      {
        id: DEMO_IDS.auditLogs.documentCreated,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "DOCUMENT_CREATED",
        resourceType: "medical_documents",
        resourceId: DEMO_IDS.clinicalDocuments.todayMarcosPrescription,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { documentType: "PRESCRIPTION", verificationCode: "CC-DEMO-2026-RX01" },
        createdAt: bahiaTimestamp(todayBa, "08:26"),
      },
      {
        id: DEMO_IDS.auditLogs.addendumCreated,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "CLINICAL_ADDENDUM_CREATED",
        resourceType: "clinical_record_addendum",
        resourceId: DEMO_IDS.addendums.todayMarcosAddendum,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned },
        createdAt: bahiaTimestamp(todayBa, "08:28"),
      },
    ] satisfies (NewAuditLog & {
      readonly action: AuditAction;
      readonly resourceType: AuditResourceType;
    })[])
    .onConflictDoNothing();
}
