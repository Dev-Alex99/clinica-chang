import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appointments, patients } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { listEncounters } from "./encounter-service";

function birthDateYearsAgo(years: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(new Date());
  return `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;
}

describe("queue rows carry the patient's age, the visit type and the reception note (spec 03, D4)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("shows a follow-up's age label, type and reception note truncated to 140 characters, to doctor and reception", async () => {
    await databases.owner
      .update(patients)
      .set({ birthDate: birthDateYearsAgo(42) })
      .where(eq(patients.id, graph.patientId));
    await databases.owner
      .update(appointments)
      .set({ appointmentType: "FOLLOW_UP", notesReception: `Traz exames. ${"x".repeat(200)}` })
      .where(eq(appointments.id, graph.appointmentId));
    const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));

    for (const actor of [doctor, secretary]) {
      const row = (await listEncounters(clinic.scope, actor)).find(
        (item) => item.id === graph.encounterId,
      );
      expect(row?.patientAgeLabel).toBe("42 anos");
      expect(row?.appointmentType).toBe("FOLLOW_UP");
      expect(row?.receptionNote).toHaveLength(140);
      expect(row?.receptionNote?.startsWith("Traz exames. xxx")).toBe(true);
    }
  });

  it("reports an encounter without an appointment as WALK_IN with no note", async () => {
    const patientId = await clinic.fixtures.patient();
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: graph.professionalId,
      specialtyId: graph.specialtyId,
      roomId: graph.roomId,
    });

    const row = (await listEncounters(clinic.scope, doctor)).find(
      (item) => item.id === encounterId,
    );

    expect(row).toMatchObject({ appointmentType: "WALK_IN", receptionNote: null });
  });
});
