import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import {
  createPatientMedication,
  listPatientMedications,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { lockPatient } from "@/db/row-locks";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { doctorActor as doctorActorOf } from "@/test/test-actors";
import { createClinicalDocument, revokeClinicalDocument } from "./document-service";
import { PrescriptionSafetyAckRequiredError } from "./prescription-issuance-policy";
import type { CreateClinicalDocumentInput } from "./document-service";
import { grantTestChartAccess } from "@/test/chart-access";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-rx-medication-sync",
};

const AMOXICILLIN_7_DAYS = {
  medication: "Amoxicilina 500 mg (cápsula)",
  catalogId: "med-amoxicilina-500",
  dosage: "1 cápsula",
  route: "ORAL",
  frequency: "8/8h",
  duration: { kind: "DAYS", days: 7 },
  quantity: "21 cápsulas",
  addToActiveMedications: true,
} as const;

const LOSARTAN_CONTINUOUS = {
  medication: "Losartana Potássica 50 mg (comprimido)",
  catalogId: "med-losartana-50",
  dosage: "1 comprimido",
  route: "ORAL",
  frequency: "1x ao dia",
  duration: { kind: "CONTINUOUS" },
  addToActiveMedications: true,
} as const;

const IBUPROFEN_5_DAYS = {
  medication: "Ibuprofeno 600 mg (comprimido)",
  catalogId: "med-ibuprofeno-600",
  dosage: "1 comprimido",
  frequency: "8/8h",
  duration: { kind: "DAYS", days: 5 },
  addToActiveMedications: true,
} as const;

function clinicDateShiftedFromToday(days: number): string {
  return formatDateInClinicTimezone(new Date(Date.now() + days * 86_400_000));
}

interface Consultation {
  readonly patientId: string;
  readonly encounterId: string;
}

describe("prescription → medications in use (spec 03, D9)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let scope: TenantScope;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let doctor: AuthActor;
  let professionalId: string;
  let specialtyId: string;
  let roomId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    scope = clinic.scope;
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-rx-sync-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
    const professional = await clinic.fixtures.professional();
    professionalId = professional.professionalId;
    doctor = doctorActorOf(professional);
    specialtyId = await clinic.fixtures.specialty();
    roomId = await clinic.fixtures.room();
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  async function newConsultation(patientId?: string): Promise<Consultation> {
    const patient = patientId ?? (await clinic.fixtures.patient());
    const encounterId = await clinic.fixtures.encounter({
      patientId: patient,
      professionalId,
      specialtyId,
      roomId,
    });
    return { patientId: patient, encounterId };
  }

  function prescribe(
    consultation: Consultation,
    items: NonNullable<CreateClinicalDocumentInput["items"]>,
  ): Promise<ClinicalDocument> {
    return createClinicalDocument(
      scope,
      doctor,
      {
        encounterId: consultation.encounterId,
        patientId: consultation.patientId,
        documentType: "PRESCRIPTION",
        items,
      },
      CLIENT_META,
      documentStore,
    );
  }

  function medicationsOf(patientId: string) {
    return listPatientMedications(scope, doctor, patientId, CLIENT_META);
  }

  function recordByHand(patientId: string, medicationName: string) {
    return createPatientMedication(scope, doctor, patientId, { medicationName }, CLIENT_META);
  }

  function revoke(document: ClinicalDocument): Promise<ClinicalDocument> {
    return revokeClinicalDocument(
      scope,
      doctor,
      document.id,
      { reason: "Prescrição emitida por engano." },
      CLIENT_META,
    );
  }

  it("refuses with 403 an issuer who revokes as a psychologist, without an active CRM (review N4)", async () => {
    const consultation = await newConsultation();
    const document = await prescribe(consultation, [AMOXICILLIN_7_DAYS]);
    // The same professional, now acting with an active CRP and no active CRM.
    const asPsychologist: AuthActor = {
      ...doctor,
      roles: ["DOCTOR", "PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      councilType: "CRP",
      councilActive: true,
    };

    const error = await revokeClinicalDocument(
      scope,
      asPsychologist,
      document.id,
      { reason: "Prescrição emitida por engano." },
      CLIENT_META,
    ).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(AuthorizationError);
    expect(await medicationsOf(consultation.patientId)).toHaveLength(1);
  });

  describe("an item taken only if needed (review N11)", () => {
    const DIPYRONE_IF_NEEDED = {
      medication: "Dipirona Sódica 500 mg (comprimido)",
      catalogId: "med-dipirona-500",
      dosage: "1 comprimido",
      frequency: "até 6/6h",
      duration: { kind: "AS_NEEDED" },
      instructions: "Se dor ou febre.",
      addToActiveMedications: true,
    } as const;

    it("is not added to the medications in use, which it would never leave", async () => {
      const consultation = await newConsultation();

      await prescribe(consultation, [DIPYRONE_IF_NEEDED]);

      expect(await medicationsOf(consultation.patientId)).toEqual([]);
    });

    it("leaves the stop date of the same drug already in use for a set number of days", async () => {
      const consultation = await newConsultation();
      await prescribe(consultation, [
        { ...DIPYRONE_IF_NEEDED, duration: { kind: "DAYS", days: 5 } },
      ]);

      await prescribe(await newConsultation(consultation.patientId), [DIPYRONE_IF_NEEDED]);

      const medications = await medicationsOf(consultation.patientId);
      expect(medications).toHaveLength(1);
      expect(medications[0]).toMatchObject({
        stoppedAt: clinicDateShiftedFromToday(5),
        isContinuous: false,
      });
    });
  });

  it("adds a 7-day amoxicillin to the medications in use, stopping in 7 days", async () => {
    const consultation = await newConsultation();

    const document = await prescribe(consultation, [AMOXICILLIN_7_DAYS]);

    const medications = await medicationsOf(consultation.patientId);
    expect(medications).toHaveLength(1);
    expect(medications[0]).toMatchObject({
      medicationName: "Amoxicilina 500 mg (cápsula)",
      dosage: "1 cápsula",
      frequency: "8/8h",
      route: "Via oral",
      isActive: true,
      isContinuous: false,
      startedAt: clinicDateShiftedFromToday(0),
      stoppedAt: clinicDateShiftedFromToday(7),
      sourceDocumentId: document.id,
      lastPrescribedDocumentId: document.id,
    });
  });

  it("adds a continuous losartan as continuous, with no stop date", async () => {
    const consultation = await newConsultation();

    await prescribe(consultation, [LOSARTAN_CONTINUOUS]);

    const medications = await medicationsOf(consultation.patientId);
    expect(medications).toHaveLength(1);
    expect(medications[0]).toMatchObject({
      medicationName: "Losartana Potássica 50 mg (comprimido)",
      isActive: true,
      isContinuous: true,
      stoppedAt: null,
    });
  });

  it("does not duplicate a losartan already in use: it refreshes its last prescription", async () => {
    const consultation = await newConsultation();
    const existing = await recordByHand(
      consultation.patientId,
      "losartana potassica 50 mg (comprimido)",
    );

    const document = await prescribe(consultation, [LOSARTAN_CONTINUOUS]);

    const medications = await medicationsOf(consultation.patientId);
    expect(medications).toHaveLength(1);
    expect(medications[0]).toMatchObject({
      id: existing.id,
      medicationName: "losartana potassica 50 mg (comprimido)",
      sourceDocumentId: null,
      lastPrescribedDocumentId: document.id,
      lastPrescribedAt: document.issuedAt,
    });
  });

  describe("renewing a medication already in use (review I2)", () => {
    it("extends its stop date to the renewal's, with the renewal's posology", async () => {
      const consultation = await newConsultation();
      await prescribe(consultation, [AMOXICILLIN_7_DAYS]);

      await prescribe(consultation, [
        {
          ...AMOXICILLIN_7_DAYS,
          dosage: "2 cápsulas",
          frequency: "12/12h",
          duration: { kind: "DAYS", days: 14 },
        },
      ]);

      const medications = await medicationsOf(consultation.patientId);
      expect(medications).toHaveLength(1);
      expect(medications[0]).toMatchObject({
        isActive: true,
        isContinuous: false,
        dosage: "2 cápsulas",
        frequency: "12/12h",
        stoppedAt: clinicDateShiftedFromToday(14),
      });
    });

    it("keeps the later stop date when the renewal is shorter", async () => {
      const consultation = await newConsultation();
      await prescribe(consultation, [AMOXICILLIN_7_DAYS]);

      await prescribe(consultation, [
        { ...AMOXICILLIN_7_DAYS, duration: { kind: "DAYS", days: 3 } },
      ]);

      const [medication] = await medicationsOf(consultation.patientId);
      expect(medication?.stoppedAt).toBe(clinicDateShiftedFromToday(7));
    });

    it("makes it continuous, with no stop date, when renewed for continuous use", async () => {
      const consultation = await newConsultation();
      await prescribe(consultation, [AMOXICILLIN_7_DAYS]);

      await prescribe(consultation, [{ ...AMOXICILLIN_7_DAYS, duration: { kind: "CONTINUOUS" } }]);

      const [medication] = await medicationsOf(consultation.patientId);
      expect(medication).toMatchObject({ isContinuous: true, stoppedAt: null });
    });

    it("keeps a continuous medication continuous when renewed for a few days", async () => {
      const consultation = await newConsultation();
      await prescribe(consultation, [LOSARTAN_CONTINUOUS]);

      await prescribe(consultation, [
        { ...LOSARTAN_CONTINUOUS, duration: { kind: "DAYS", days: 30 } },
      ]);

      const [medication] = await medicationsOf(consultation.patientId);
      expect(medication).toMatchObject({ isContinuous: true, stoppedAt: null });
    });
  });

  describe("concurrent writes to one patient's medications (review I6)", () => {
    /** Holds the patient's lock while `racers` start, so each one queues before any proceeds. */
    async function raceBehindPatientLock(
      patientId: string,
      racers: ReadonlyArray<() => Promise<unknown>>,
    ) {
      const settled: Promise<unknown>[] = [];
      await scope.run(async (tx) => {
        await lockPatient(tx, patientId);
        const holder = await backendPid(tx);
        for (const [index, racer] of racers.entries()) {
          settled.push(
            racer().then(
              () => "ok",
              (error: unknown) => error,
            ),
          );
          await waitUntilBlockedBehind(databases.owner, holder, index + 1);
        }
      });
      return Promise.all(settled);
    }

    it("adds a drug once when two prescriptions of it are issued at the same time", async () => {
      const consultation = await newConsultation();

      const outcomes = await raceBehindPatientLock(consultation.patientId, [
        () => prescribe(consultation, [AMOXICILLIN_7_DAYS]),
        () => prescribe(consultation, [AMOXICILLIN_7_DAYS]),
      ]);

      expect(outcomes).toEqual(["ok", "ok"]);
      expect(await medicationsOf(consultation.patientId)).toHaveLength(1);
    });

    // Both racers already hold a KEY SHARE on the patient row (their inserts' foreign keys), so
    // PostgreSQL does not queue them FIFO on the upgrade: either may go first. Each order is valid
    // (revoked then added again, or renewed then kept); what must never happen is the drug ending
    // inactive, out of "em uso" and of the interaction check.
    it("keeps the drug in use exactly once when a revocation races a new prescription of it", async () => {
      const consultation = await newConsultation();
      const original = await prescribe(consultation, [AMOXICILLIN_7_DAYS]);

      const outcomes = await raceBehindPatientLock(consultation.patientId, [
        () => revoke(original),
        () => prescribe(consultation, [AMOXICILLIN_7_DAYS]),
      ]);

      expect(outcomes).toEqual(["ok", "ok"]);
      const medications = await medicationsOf(consultation.patientId);
      expect(medications.filter((row) => row.isActive)).toHaveLength(1);
    });
  });

  it("adds nothing when the item is unchecked, and audits only counts", async () => {
    const consultation = await newConsultation();

    await prescribe(consultation, [{ ...AMOXICILLIN_7_DAYS, addToActiveMedications: false }]);
    expect(await medicationsOf(consultation.patientId)).toHaveLength(0);

    const free = await prescribe(consultation, [
      { medication: "Fórmula manipulada X", frequency: "1x ao dia", addToActiveMedications: true },
      { ...AMOXICILLIN_7_DAYS, addToActiveMedications: false },
    ]);
    const medications = await medicationsOf(consultation.patientId);
    expect(medications.map((medication) => medication.medicationName)).toEqual([
      "Fórmula manipulada X",
    ]);

    const audits = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, consultation.patientId),
          eq(auditLogs.action, "PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION"),
        ),
      );
    expect(audits).toEqual([
      { metadata: { documentId: free.id, createdCount: 1, refreshedCount: 0 } },
    ]);
  });

  it("alerts the next consultation's prescription about a drug prescribed in the previous one, while it lasts", async () => {
    const first = await newConsultation();
    await prescribe(first, [IBUPROFEN_5_DAYS]);
    const second = await newConsultation(first.patientId);

    const error: unknown = await prescribe(second, [
      { medication: "Varfarina 5 mg", frequency: "1x ao dia" },
    ]).then(
      () => null,
      (rejection: unknown) => rejection,
    );

    expect(error).toBeInstanceOf(PrescriptionSafetyAckRequiredError);
    expect(
      error instanceof PrescriptionSafetyAckRequiredError
        ? error.alerts.map((alert) => alert.kind)
        : [],
    ).toEqual(["DRUG_INTERACTION"]);
  });

  it("revoking deactivates only what the prescription created and nobody changed afterwards", async () => {
    const consultation = await newConsultation();
    await recordByHand(consultation.patientId, "Losartana Potássica 50 mg (comprimido)");
    const document = await prescribe(consultation, [
      AMOXICILLIN_7_DAYS,
      LOSARTAN_CONTINUOUS,
      IBUPROFEN_5_DAYS,
    ]);
    const ibuprofen = (await medicationsOf(consultation.patientId)).find((row) =>
      row.medicationName.startsWith("Ibuprofeno"),
    );
    if (ibuprofen === undefined) {
      throw new Error("Expected the prescription to add ibuprofen");
    }
    await updatePatientMedication(
      scope,
      doctor,
      consultation.patientId,
      { id: ibuprofen.id, dosage: "1/2 comprimido" },
      CLIENT_META,
    );

    await revoke(document);

    const byName = new Map(
      (await medicationsOf(consultation.patientId)).map((row) => [
        row.medicationName,
        row.isActive,
      ]),
    );
    expect(Object.fromEntries(byName)).toEqual({
      "Amoxicilina 500 mg (cápsula)": false,
      "Losartana Potássica 50 mg (comprimido)": true,
      "Ibuprofeno 600 mg (comprimido)": true,
    });
  });

  it("revoking leaves a medication that a later prescription renewed", async () => {
    const first = await newConsultation();
    const original = await prescribe(first, [LOSARTAN_CONTINUOUS]);
    await prescribe(await newConsultation(first.patientId), [LOSARTAN_CONTINUOUS]);

    await revoke(original);

    const medications = await medicationsOf(first.patientId);
    expect(medications.map((row) => row.isActive)).toEqual([true]);
  });

  it("syncing in one clinic never touches another clinic's medications", async () => {
    const other = await createTestClinic(databases);
    const otherDoctor = doctorActorOf(await other.fixtures.professional());
    const otherPatient = await other.fixtures.patient();
    await grantTestChartAccess(other.scope, otherDoctor, otherPatient);
    const otherMedication = await createPatientMedication(
      other.scope,
      otherDoctor,
      otherPatient,
      { medicationName: "Amoxicilina 500 mg (cápsula)" },
      CLIENT_META,
    );

    const consultation = await newConsultation();
    const document = await prescribe(consultation, [AMOXICILLIN_7_DAYS]);
    await revoke(document);

    const otherMedications = await listPatientMedications(
      other.scope,
      otherDoctor,
      otherPatient,
      CLIENT_META,
    );
    expect(otherMedications).toHaveLength(1);
    expect(otherMedications[0]).toMatchObject({
      id: otherMedication.id,
      isActive: true,
      sourceDocumentId: null,
      lastPrescribedDocumentId: null,
    });
    expect(await medicationsOf(consultation.patientId)).toHaveLength(1);
  });
});
