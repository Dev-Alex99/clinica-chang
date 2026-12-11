import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appointments } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import {
  AppointmentNotFoundError,
  AppointmentValidationError,
  createAppointment,
  listAppointments,
  updateAppointment,
} from "./appointment-service";
import { formatDateInClinicTimezone } from "./appointment-schemas";
import { getClinicCatalog } from "./clinic-catalog";

function secretary(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    activeRole: "SECRETARY",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

/** A slot two days ahead, booked as encaixe so working hours do not matter. */
function encaixeSlot(hourUtc: number): {
  scheduledStart: string;
  scheduledEnd: string;
  isWalkIn: true;
  allowOverlap: true;
} {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 2);
  start.setUTCHours(hourUtc, 0, 0, 0);
  return {
    scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 30 * 60_000).toISOString(),
    isWalkIn: true,
    allowOverlap: true,
  };
}

describe("agenda per clinic (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let graphB: EncounterGraph;
  let secretaryA: AuthActor;
  let secretaryB: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    graphB = await clinicB.fixtures.encounterGraph();
    secretaryA = secretary(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    secretaryB = secretary(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("books an appointment in clinic A with clinic A's patient, professional, specialty and room", async () => {
    const created = await createAppointment(clinicA.scope, secretaryA, {
      patientId: graphA.patientId,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
      ...encaixeSlot(12),
    });

    const listedByA = await listAppointments(clinicA.scope, secretaryA, {
      date: formatDateInClinicTimezone(created.scheduledStart),
    });
    expect(listedByA.map((item) => item.id)).toContain(created.id);
  });

  it("refuses an appointment in clinic A that points at clinic B's patient, room, professional or specialty, and books nothing", async () => {
    const valid = {
      patientId: graphA.patientId,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
      ...encaixeSlot(13),
    };

    for (const foreign of [
      { patientId: graphB.patientId },
      { roomId: graphB.roomId },
      { professionalId: graphB.professionalId },
      { specialtyId: graphB.specialtyId },
    ]) {
      await expect(
        createAppointment(clinicA.scope, secretaryA, { ...valid, ...foreign }),
      ).rejects.toBeInstanceOf(AppointmentValidationError);
    }

    const ofPatientB = await databases.owner
      .select({ id: appointments.id })
      .from(appointments)
      .where(eq(appointments.patientId, graphB.patientId));
    expect(ofPatientB.map((row) => row.id)).toEqual([graphB.appointmentId]);
  });

  it("refuses to move clinic A's appointment to clinic B's room or professional", async () => {
    for (const foreign of [{ roomId: graphB.roomId }, { professionalId: graphB.professionalId }]) {
      await expect(
        updateAppointment(clinicA.scope, secretaryA, graphA.appointmentId, foreign),
      ).rejects.toBeInstanceOf(AppointmentValidationError);
    }
  });

  it("hides clinic A's agenda and catalog from clinic B, which gets NotFound on A's appointment", async () => {
    const today = formatDateInClinicTimezone(new Date());
    const listedByB = await listAppointments(clinicB.scope, secretaryB, { date: today });
    expect(listedByB.map((item) => item.id)).not.toContain(graphA.appointmentId);

    const catalogB = await getClinicCatalog(clinicB.scope, secretaryB);
    expect(catalogB.rooms.map((room) => room.id)).not.toContain(graphA.roomId);
    expect(catalogB.rooms.map((room) => room.id)).toContain(graphB.roomId);
    expect(catalogB.professionals.map((prof) => prof.id)).not.toContain(graphA.professionalId);

    await expect(
      updateAppointment(clinicB.scope, secretaryB, graphA.appointmentId, { status: "CANCELLED" }),
    ).rejects.toBeInstanceOf(AppointmentNotFoundError);

    const [untouched] = await databases.owner
      .select({ status: appointments.status })
      .from(appointments)
      .where(eq(appointments.id, graphA.appointmentId));
    expect(untouched?.status).toBe("SCHEDULED");
  });
});
