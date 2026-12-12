import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinicalRecords, encounters, patientAllergies, patients } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { adminActor, doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { ProfessionalFixture, TestClinic, TestDatabases } from "@/test/test-clinic";
import { listMyPatients } from "./my-patients-service";
import type { MyPatientsPage } from "./my-patients-service";

const META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-my-patients" };
const DAY_MS = 86_400_000;

interface Desk {
  readonly roomId: string;
  readonly medicalSpecialtyId: string;
  readonly psychologySpecialtyId: string;
}

async function rejection(attempt: Promise<unknown>): Promise<unknown> {
  return attempt.then(
    () => null,
    (error: unknown) => error,
  );
}

function patientIds(page: MyPatientsPage): string[] {
  return page.items.map((item) => item.patientId);
}

describe("listMyPatients (spec 07, ticket 01)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let deskA: Desk;

  async function makeDesk(clinic: TestClinic): Promise<Desk> {
    return {
      roomId: await clinic.fixtures.room(),
      medicalSpecialtyId: await clinic.fixtures.specialty(),
      psychologySpecialtyId: await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" }),
    };
  }

  async function namedPatient(
    clinic: TestClinic,
    fullName: string,
    socialName: string | null = null,
  ): Promise<string> {
    const patientId = await clinic.fixtures.patient();
    await clinic.scope.run((tx) =>
      tx.update(patients).set({ fullName, socialName }).where(eq(patients.id, patientId)),
    );
    return patientId;
  }

  /** An encounter `daysAgo` days back, with the doctor's prontuário for it. */
  async function medicalVisit(
    clinic: TestClinic,
    desk: Desk,
    doctor: ProfessionalFixture,
    patientId: string,
    options: {
      readonly daysAgo: number;
      readonly cid10?: string;
      readonly ciap2?: readonly string[];
    },
  ): Promise<string> {
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: doctor.professionalId,
      specialtyId: desk.medicalSpecialtyId,
      roomId: desk.roomId,
    });
    await clinic.scope.run(async (tx) => {
      await tx
        .update(encounters)
        .set({ checkedInAt: new Date(Date.now() - options.daysAgo * DAY_MS) })
        .where(eq(encounters.id, encounterId));
      await tx.insert(clinicalRecords).values({
        id: generateUuidV7(),
        encounterId,
        patientId,
        professionalId: doctor.professionalId,
        specialtyId: desk.medicalSpecialtyId,
        schemaVersion: "general_medicine_v1",
        primaryCid10Code: options.cid10 ?? null,
        ciap2Codes: [...(options.ciap2 ?? [])],
      });
    });
    return encounterId;
  }

  async function psychologySession(
    clinic: TestClinic,
    desk: Desk,
    psychologist: ProfessionalFixture,
    patientId: string,
    daysAgo: number,
  ): Promise<void> {
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: psychologist.professionalId,
      specialtyId: desk.psychologySpecialtyId,
      roomId: desk.roomId,
    });
    await clinic.scope.run((tx) =>
      tx
        .update(encounters)
        .set({ checkedInAt: new Date(Date.now() - daysAgo * DAY_MS) })
        .where(eq(encounters.id, encounterId)),
    );
    await clinic.fixtures.psychologyRecord({
      psychologistId: psychologist.professionalId,
      patientId,
      encounterId,
    });
  }

  async function auditRowsOf(actor: AuthActor) {
    return databases.owner
      .select({ metadata: auditLogs.metadata, patientId: auditLogs.patientId })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorId, actor.userId), eq(auditLogs.action, "PATIENTS_LISTED")));
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    deskA = await makeDesk(clinicA);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lists the doctor's own patients, latest visit first, with the last diagnosis and a severe-allergy flag", async () => {
    const doctor = await clinicA.fixtures.professional();
    const otherDoctor = await clinicA.fixtures.professional();
    const ana = await namedPatient(clinicA, "Ana Souza", "Aninha");
    const bruno = await namedPatient(clinicA, "Bruno Lima");
    const othersPatient = await namedPatient(clinicA, "Carla Dias");

    await medicalVisit(clinicA, deskA, doctor, ana, { daysAgo: 20, cid10: "J30.4" });
    await medicalVisit(clinicA, deskA, doctor, ana, { daysAgo: 2, cid10: "I10" });
    await medicalVisit(clinicA, deskA, doctor, bruno, { daysAgo: 5, ciap2: ["K86"] });
    await medicalVisit(clinicA, deskA, otherDoctor, othersPatient, { daysAgo: 1, cid10: "I10" });
    // Another doctor's later visit does not change Bruno's last consultation with this doctor.
    await medicalVisit(clinicA, deskA, otherDoctor, bruno, { daysAgo: 1, cid10: "J30.4" });
    await clinicA.scope.run((tx) =>
      tx.insert(patientAllergies).values([
        {
          patientId: ana,
          category: "MEDICATION",
          substance: "Penicilina",
          severity: "LIFE_THREATENING",
          recordedBy: doctor.professionalId,
        },
        {
          patientId: bruno,
          category: "MEDICATION",
          substance: "Dipirona",
          severity: "MILD",
          recordedBy: doctor.professionalId,
        },
      ]),
    );

    const page = await listMyPatients(clinicA.scope, doctorActor(doctor), {}, META);

    expect(page.domain).toBe("MEDICAL");
    expect(page.total).toBe(2);
    expect(page.items).toEqual([
      expect.objectContaining({
        patientId: ana,
        displayName: "Aninha",
        fullName: "Ana Souza",
        birthDate: "1990-01-01",
        diagnosis: expect.objectContaining({ system: "CID10", code: "I10" }),
        hasSevereAllergy: true,
      }),
      expect.objectContaining({
        patientId: bruno,
        displayName: "Bruno Lima",
        diagnosis: expect.objectContaining({ system: "CIAP2", code: "K86" }),
        hasSevereAllergy: false,
      }),
    ]);
    const [first, second] = page.items;
    expect(first?.lastVisitAt.getTime()).toBeGreaterThan(Date.now() - 3 * DAY_MS);
    expect(second?.lastVisitAt.getTime()).toBeLessThan(Date.now() - 4 * DAY_MS);
    if (first?.domain === "MEDICAL") {
      expect(first.diagnosis?.description.length).toBeGreaterThan(0);
    }
  });

  it("filters by period and by name (social or civil), and pages the result", async () => {
    const doctor = await clinicA.fixtures.professional();
    const recent = await namedPatient(clinicA, "Daniela Rocha");
    const month = await namedPatient(clinicA, "Eduardo Prado", "Duda");
    const old = await namedPatient(clinicA, "Fábio Nunes");
    await medicalVisit(clinicA, deskA, doctor, recent, { daysAgo: 3 });
    await medicalVisit(clinicA, deskA, doctor, month, { daysAgo: 25 });
    await medicalVisit(clinicA, deskA, doctor, old, { daysAgo: 80 });
    const actor = doctorActor(doctor);

    const week = await listMyPatients(clinicA.scope, actor, { period: "7" }, META);
    const thirty = await listMyPatients(clinicA.scope, actor, { period: "30" }, META);
    const ninety = await listMyPatients(clinicA.scope, actor, { period: "90" }, META);
    const bySocial = await listMyPatients(clinicA.scope, actor, { period: "90", q: "duda" }, META);
    const byCivil = await listMyPatients(clinicA.scope, actor, { period: "90", q: "nunes" }, META);
    const secondPage = await listMyPatients(
      clinicA.scope,
      actor,
      { period: "90", limit: "2", offset: "2" },
      META,
    );

    expect(patientIds(week)).toEqual([recent]);
    expect(patientIds(thirty)).toEqual([recent, month]);
    expect(patientIds(ninety)).toEqual([recent, month, old]);
    expect(patientIds(bySocial)).toEqual([month]);
    expect(patientIds(byCivil)).toEqual([old]);
    expect(secondPage).toMatchObject({ total: 3, limit: 2, offset: 2 });
    expect(patientIds(secondPage)).toEqual([old]);
  });

  it("finds Antônio by typing antonio, and Antonio by typing ANTÔNIO, in the doctor's and the psychologist's lists", async () => {
    const doctor = await clinicA.fixtures.professional();
    const psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    const accented = await namedPatient(clinicA, "Antônio Ferreira");
    const plainSocial = await namedPatient(clinicA, "Maria José Lopes", "Antonio Lopes");
    const other = await namedPatient(clinicA, "Beatriz Antunes");
    for (const patientId of [accented, plainSocial, other]) {
      await medicalVisit(clinicA, deskA, doctor, patientId, { daysAgo: 1 });
      await psychologySession(clinicA, deskA, psychologist, patientId, 1);
    }

    for (const actor of [doctorActor(doctor), psychologistActor(psychologist)]) {
      const plain = await listMyPatients(clinicA.scope, actor, { q: "antonio" }, META);
      const shouted = await listMyPatients(clinicA.scope, actor, { q: "ANTÔNIO" }, META);

      expect(new Set(patientIds(plain))).toEqual(new Set([accented, plainSocial]));
      expect(new Set(patientIds(shouted))).toEqual(new Set([accented, plainSocial]));
      expect(plain.total).toBe(2);
    }
  });

  it("refuses a period outside 7, 30 and 90 days as invalid", async () => {
    const doctor = await clinicA.fixtures.professional();

    const error = await rejection(
      listMyPatients(clinicA.scope, doctorActor(doctor), { period: "365" }, META),
    );

    expect(error).toMatchObject({ name: "ZodError" });
  });

  it("keeps psychology apart: the psychologist sees only her session patients, without medical data; the doctor never sees them", async () => {
    const doctor = await clinicA.fixtures.professional();
    const psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    const otherPsychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    const shared = await namedPatient(clinicA, "Gabriela Melo");
    const therapyOnly = await namedPatient(clinicA, "Heitor Reis");
    const othersClient = await namedPatient(clinicA, "Iara Costa");
    await medicalVisit(clinicA, deskA, doctor, shared, { daysAgo: 1, cid10: "I10" });
    await psychologySession(clinicA, deskA, psychologist, shared, 4);
    await psychologySession(clinicA, deskA, psychologist, therapyOnly, 2);
    await psychologySession(clinicA, deskA, otherPsychologist, othersClient, 1);

    const psychologyPage = await listMyPatients(
      clinicA.scope,
      psychologistActor(psychologist),
      {},
      META,
    );
    const medicalPage = await listMyPatients(clinicA.scope, doctorActor(doctor), {}, META);

    expect(psychologyPage.domain).toBe("PSYCHOLOGY");
    expect(patientIds(psychologyPage)).toEqual([therapyOnly, shared]);
    for (const item of psychologyPage.items) {
      expect(item).not.toHaveProperty("diagnosis");
      expect(item).not.toHaveProperty("hasSevereAllergy");
    }
    expect(patientIds(medicalPage)).toEqual([shared]);
  });

  it("never lists another clinic's patients", async () => {
    const doctorA = await clinicA.fixtures.professional();
    const deskB = await makeDesk(clinicB);
    const doctorB = await clinicB.fixtures.professional();
    const patientB = await namedPatient(clinicB, "João Clínica B");
    await medicalVisit(clinicB, deskB, doctorB, patientB, { daysAgo: 1 });

    // The doctor of clinic B, acting in clinic A's scope (RLS), sees nothing of clinic B.
    const crossed = await listMyPatients(clinicA.scope, doctorActor(doctorB), {}, META);
    const own = await listMyPatients(clinicB.scope, doctorActor(doctorB), {}, META);
    const stranger = await listMyPatients(clinicB.scope, doctorActor(doctorA), {}, META);

    expect(crossed.items).toEqual([]);
    expect(patientIds(own)).toEqual([patientB]);
    expect(stranger.items).toEqual([]);
  });

  it("refuses reception and administration without a council (403)", async () => {
    const secretary = secretaryActor(await clinicA.fixtures.user());
    const admin = adminActor(await clinicA.fixtures.user({ roles: ["ADMIN"] }));

    for (const actor of [secretary, admin]) {
      const error = await rejection(listMyPatients(clinicA.scope, actor, {}, META));
      expect(error).toBeInstanceOf(AuthorizationError);
      expect(error).toMatchObject({ statusCode: 403 });
    }
  });

  it("audits each listing as PATIENTS_LISTED with counts only, never the search text", async () => {
    const doctor = await clinicA.fixtures.professional();
    const patientId = await namedPatient(clinicA, "Lucas Teixeira");
    await medicalVisit(clinicA, deskA, doctor, patientId, { daysAgo: 1 });
    const actor = doctorActor(doctor);

    await listMyPatients(clinicA.scope, actor, { q: "Teixeira", period: "7" }, META);

    const rows = await auditRowsOf(actor);
    expect(rows).toEqual([
      {
        patientId: null,
        metadata: {
          list: "MY_PATIENTS",
          domain: "MEDICAL",
          periodDays: 7,
          resultCount: 1,
          offset: 0,
          filtered: true,
        },
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("Teixeira");
  });
});
