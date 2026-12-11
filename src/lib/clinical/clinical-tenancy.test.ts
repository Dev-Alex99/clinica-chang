import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clinicalRecordAddendums,
  clinicalRecords,
  examOrders,
  patientMedications,
} from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createReferral,
  listReferrals,
  ReferralNotFoundError,
  resolveReferral,
} from "@/lib/referrals/referral-service";
import {
  ClinicalTemplateNotFoundError,
  createTemplate,
  deleteTemplate,
  listTemplates,
} from "@/lib/templates/template-service";

import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  addClinicalRecordAddendum,
  ClinicalRecordNotFoundError,
  createClinicalRecord,
  getClinicalRecordById,
  listClinicalRecords,
  signClinicalRecord,
  updateClinicalRecord,
} from "./clinical-service";
import { createPatientCondition, listPatientConditions } from "./conditions-service";
import {
  createExamOrder,
  ExamOrderNotFoundError,
  listExamOrders,
  updateExamOrder,
} from "./exam-orders-service";
import {
  createPatientMedication,
  listPatientMedications,
  updatePatientMedication,
} from "./medications-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinical-tenancy",
};

describe("The medical record of one clinic is invisible to every other clinic", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let doctorOfA: AuthActor;
  let doctorOfB: AuthActor;

  async function recordRow(recordId: string) {
    const [row] = await databases.owner
      .select({ status: clinicalRecords.status, updatedAt: clinicalRecords.updatedAt })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId));
    return row;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    doctorOfA = doctorActor(graphA);
    doctorOfB = doctorActor(await clinicB.fixtures.encounterGraph());
  });

  afterAll(async () => {
    await databases.end();
  });

  it("answers NotFound when a doctor of B reads, edits, signs or appends to a record of A, and changes nothing", async () => {
    const encounterId = await clinicA.fixtures.encounter({
      patientId: graphA.patientId,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
    });
    const { id: recordId } = await createClinicalRecord(
      clinicA.scope,
      doctorOfA,
      {
        encounterId,
        subjective: "Cefaleia.",
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    const before = await recordRow(recordId);

    await expect(
      getClinicalRecordById(clinicB.scope, doctorOfB, recordId, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
    await expect(
      updateClinicalRecord(
        clinicB.scope,
        doctorOfB,
        recordId,
        { subjective: "Alterado por outra clínica." },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
    await expect(
      signClinicalRecord(clinicB.scope, doctorOfB, recordId, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
    await expect(
      addClinicalRecordAddendum(
        clinicB.scope,
        doctorOfB,
        recordId,
        { reason: "Correção", content: "Adendo vindo de outra clínica." },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ClinicalRecordNotFoundError);
    await expect(
      listClinicalRecords(clinicB.scope, doctorOfB, { patientId: graphA.patientId }, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    expect(await recordRow(recordId)).toEqual(before);
    const addendums = await databases.owner
      .select({ id: clinicalRecordAddendums.id })
      .from(clinicalRecordAddendums)
      .where(eq(clinicalRecordAddendums.clinicalRecordId, recordId));
    expect(addendums).toEqual([]);
    // Its own clinic still reads it.
    const own = await getClinicalRecordById(clinicA.scope, doctorOfA, recordId, CLIENT_META);
    expect(own.id).toBe(recordId);
  });

  it("answers 404 when a doctor of B opens a record on an encounter of A, and writes nothing", async () => {
    const error = await createClinicalRecord(
      clinicB.scope,
      doctorOfB,
      {
        encounterId: graphA.encounterId,
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    ).then(
      () => null,
      (rejection: unknown) => rejection,
    );

    expect(error).toBeInstanceOf(EncounterNotFoundError);
    expect(error).toMatchObject({ statusCode: 404 });
    const records = await databases.owner
      .select({ id: clinicalRecords.id })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.encounterId, graphA.encounterId));
    expect(records).toEqual([{ id: graphA.clinicalRecordId }]);
  });

  it("keeps a patient's conditions, medications and exam orders inside the patient's clinic", async () => {
    const patientOfA = graphA.patientId;
    const medication = await createPatientMedication(
      clinicA.scope,
      doctorOfA,
      patientOfA,
      { medicationName: "Losartana 50 mg" },
      CLIENT_META,
    );
    const order = await createExamOrder(
      clinicA.scope,
      doctorOfA,
      { patientId: patientOfA, examName: "Hemograma completo" },
      CLIENT_META,
    );

    await expect(
      listPatientConditions(clinicB.scope, doctorOfB, patientOfA, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      createPatientCondition(
        clinicB.scope,
        doctorOfB,
        patientOfA,
        { description: "Asma brônquica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      listPatientMedications(clinicB.scope, doctorOfB, patientOfA, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updatePatientMedication(
        clinicB.scope,
        doctorOfB,
        patientOfA,
        { medicationId: medication.id, isActive: false },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      listExamOrders(clinicB.scope, doctorOfB, { patientId: patientOfA }, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      updateExamOrder(clinicB.scope, doctorOfB, order.id, { status: "CANCELLED" }, CLIENT_META),
    ).rejects.toBeInstanceOf(ExamOrderNotFoundError);

    const [medicationRow] = await databases.owner
      .select({ isActive: patientMedications.isActive })
      .from(patientMedications)
      .where(eq(patientMedications.id, medication.id));
    expect(medicationRow?.isActive).toBe(true);
    const [orderRow] = await databases.owner
      .select({ status: examOrders.status })
      .from(examOrders)
      .where(eq(examOrders.id, order.id));
    expect(orderRow?.status).toBe("PENDING");
  });

  it("never shows or resolves a referral of A from B", async () => {
    const referral = await createReferral(
      clinicA.scope,
      doctorOfA,
      {
        patientId: graphA.patientId,
        sourceEncounterId: graphA.encounterId,
        kind: "RETURN_SUGGESTION",
        urgency: "SCHEDULED",
        suggestedDays: 30,
      },
      CLIENT_META,
    );
    const secretaryOfB = secretaryActor(await clinicB.fixtures.user());

    const listedInB = await listReferrals(clinicB.scope, secretaryOfB, {
      kind: "RETURN_SUGGESTION",
    });
    expect(listedInB.some((item) => item.id === referral.id)).toBe(false);
    await expect(
      resolveReferral(
        clinicB.scope,
        secretaryOfB,
        referral.id,
        { status: "SCHEDULED" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ReferralNotFoundError);
  });

  it("does not show a professional's templates of A while the same account works in B", async () => {
    const professionalOfA = await clinicA.fixtures.professional();
    const professionalIdInB = await clinicB.fixtures.member(professionalOfA.userId, {
      roles: ["DOCTOR"],
      councilType: "CRM",
    });
    if (professionalIdInB === null) {
      throw new Error("Expected a professional profile in clinic B");
    }
    const inA = doctorActor(professionalOfA);
    const inB = doctorActor({ userId: professionalOfA.userId, professionalId: professionalIdInB });
    const template = await createTemplate(
      clinicA.scope,
      inA,
      {
        category: "PRESCRIPTION",
        title: "Receita de hipertensão",
        content: { items: [{ medication: "Losartana 50 mg" }] },
      },
      CLIENT_META,
    );

    expect(await listTemplates(clinicB.scope, inB)).toEqual([]);
    await expect(
      deleteTemplate(clinicB.scope, inB, template.id, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalTemplateNotFoundError);
    expect((await listTemplates(clinicA.scope, inA)).map((item) => item.id)).toEqual([template.id]);
  });
});
