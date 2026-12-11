import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appointments, clinicalRecords, vitalSignMeasurements } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import { doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, ProfessionalFixture, TestClinic, TestDatabases } from "@/test/test-clinic";
import { getProfessionalAgenda } from "./professional-agenda-service";

/**
 * Thursday 11 March 2027, 12:00 in Bahia: its clinic week runs from Monday 8 to Sunday 14. Far from
 * the real today, so the graph's own appointment (booked now) stays out of it.
 */
const NOW = new Date("2027-03-11T15:00:00.000Z");

describe("getProfessionalAgenda (spec 03, ticket 10)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let colleague: ProfessionalFixture;

  async function appointment(
    professionalId: string,
    bahiaStart: string,
    options: { readonly note?: string; readonly status?: "SCHEDULED" | "CHECKED_IN" } = {},
  ): Promise<string> {
    const id = generateUuidV7();
    const start = new Date(`${bahiaStart}-03:00`);
    await clinic.scope.run((tx) =>
      tx.insert(appointments).values({
        id,
        patientId: graph.patientId,
        professionalId,
        specialtyId: graph.specialtyId,
        roomId: graph.roomId,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 30 * 60_000),
        appointmentType: "FOLLOW_UP",
        status: options.status ?? "SCHEDULED",
        notesReception: options.note ?? null,
        createdBy: graph.userId,
      }),
    );
    return id;
  }

  /** Checks the appointment in and records a reception triage measurement for its encounter. */
  async function triage(appointmentId: string): Promise<void> {
    const encounterId = await clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
      appointmentId,
    });
    await clinic.scope.run(async (tx) => {
      const recordId = generateUuidV7();
      await tx.insert(clinicalRecords).values({
        id: recordId,
        encounterId,
        patientId: graph.patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        schemaVersion: "general_medicine_v1",
      });
      await tx.insert(vitalSignMeasurements).values({
        patientId: graph.patientId,
        encounterId,
        clinicalRecordId: recordId,
        code: "HEART_RATE",
        value: 80,
        unit: "/min",
        measuredAt: NOW,
        source: "TRIAGE",
        recordedByUserId: graph.userId,
      });
    });
  }

  const ids = {
    todayMorning: "",
    todayAfternoon: "",
    monday: "",
    sundayNight: "",
    previousSundayNight: "",
    nextMonday: "",
    colleagueToday: "",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    colleague = await clinic.fixtures.professional();

    ids.todayMorning = await appointment(graph.professionalId, "2027-03-11T08:00:00", {
      note: "Trouxe exames.",
      status: "CHECKED_IN",
    });
    ids.todayAfternoon = await appointment(graph.professionalId, "2027-03-11T23:30:00");
    ids.monday = await appointment(graph.professionalId, "2027-03-08T00:15:00");
    ids.sundayNight = await appointment(graph.professionalId, "2027-03-14T23:00:00");
    ids.previousSundayNight = await appointment(graph.professionalId, "2027-03-07T23:30:00");
    ids.nextMonday = await appointment(graph.professionalId, "2027-03-15T08:00:00");
    ids.colleagueToday = await appointment(colleague.professionalId, "2027-03-11T09:00:00");
    await triage(ids.todayMorning);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lists only my appointments of today in the clinic timezone, in time order", async () => {
    const agenda = await getProfessionalAgenda(clinic.scope, doctor, { range: "TODAY" }, NOW);

    expect(agenda).toMatchObject({ range: "TODAY", fromDate: "2027-03-11", toDate: "2027-03-11" });
    expect(agenda.items.map((item) => item.appointmentId)).toEqual([ids.todayMorning, ids.todayAfternoon]);
    expect(agenda.items[0]).toMatchObject({
      status: "CHECKED_IN",
      appointmentType: "FOLLOW_UP",
      receptionNote: "Trouxe exames.",
      patientDisplayName: "Paciente de Teste",
      specialtyName: "Especialidade de Teste",
      hasTriage: true,
    });
    expect(agenda.items[1]).toMatchObject({ receptionNote: null, hasTriage: false });
  });

  it("lists my appointments from Monday to Sunday of the clinic week, and none of a colleague", async () => {
    const agenda = await getProfessionalAgenda(clinic.scope, doctor, { range: "WEEK" }, NOW);

    expect(agenda).toMatchObject({ range: "WEEK", fromDate: "2027-03-08", toDate: "2027-03-14" });
    expect(agenda.items.map((item) => item.appointmentId)).toEqual([
      ids.monday,
      ids.todayMorning,
      ids.todayAfternoon,
      ids.sundayNight,
    ]);
  });

  it("shows the colleague only the colleague's appointments", async () => {
    const agenda = await getProfessionalAgenda(clinic.scope, doctorActor(colleague), { range: "WEEK" }, NOW);

    expect(agenda.items.map((item) => item.appointmentId)).toEqual([ids.colleagueToday]);
  });

  it("gives a psychologist her own empty agenda and refuses reception with 403", async () => {
    const psychologist = await clinic.fixtures.professional({ councilType: "CRP" });

    expect((await getProfessionalAgenda(clinic.scope, psychologistActor(psychologist), { range: "TODAY" }, NOW)).items).toEqual(
      [],
    );
    await expect(
      getProfessionalAgenda(clinic.scope, secretaryActor(await clinic.fixtures.user()), { range: "TODAY" }, NOW),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
