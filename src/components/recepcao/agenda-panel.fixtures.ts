/*
 * Day grids for the agenda's component tests, shaped as `GET /api/v1/appointments/slots`
 * serializes them, and a fetch stub that serves them.
 */
import { vi } from "vitest";
import type { ClinicCatalogDto } from "./types";

export const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000013";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000012";

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

interface FixtureSlot {
  readonly start: string;
  readonly end: string;
  readonly status: "FREE" | "OCCUPIED" | "BLOCKED";
  /** The patient booked in an OCCUPIED slot. */
  readonly patient?: string;
  readonly appointmentStatus?: "SCHEDULED" | "CONFIRMED";
}

/** "09:00" on `date` in Bahia (UTC−3) as an ISO instant. */
function bahiaIso(date: string, time: string): string {
  const [hours = "0", minutes = "0"] = time.split(":");
  return `${date}T${String(Number(hours) + 3).padStart(2, "0")}:${minutes}:00.000Z`;
}

/** One professional's day with the given slots. */
export function dayGrid(date: string, slots: readonly FixtureSlot[]) {
  const serialized = slots.map((slot) => {
    const startIso = bahiaIso(date, slot.start);
    const endIso = bahiaIso(date, slot.end);
    const appointments =
      slot.status === "OCCUPIED"
        ? [
            {
              id: `appt-${date}-${slot.start}`,
              patientId: PATIENT_ID,
              patientDisplayName: slot.patient ?? "Paciente",
              professionalId: PROFESSIONAL_ID,
              specialtyId: "spec-1",
              specialtyName: "Clínica Geral",
              roomId: "room-1",
              roomName: "Consultório 1",
              scheduledStart: startIso,
              scheduledEnd: endIso,
              startLabel: slot.start,
              endLabel: slot.end,
              appointmentType: "FIRST_VISIT",
              status: slot.appointmentStatus ?? "CONFIRMED",
              isWalkIn: false,
              isEncaixe: false,
              notes: null,
              version: 1,
            },
          ]
        : [];
    return {
      startIso,
      endIso,
      startLabel: slot.start,
      endLabel: slot.end,
      roomId: "room-1",
      status: slot.status,
      appointments,
    };
  });
  const booked = slots.filter((slot) => slot.status === "OCCUPIED").length;
  const free = slots.filter((slot) => slot.status === "FREE").length;
  return {
    data: {
      date,
      dayOfWeek: 3,
      timezone: "America/Bahia",
      professionals: [
        {
          professionalId: PROFESSIONAL_ID,
          professionalName: "Dr. João Chang",
          councilLabel: "CRM 12345",
          defaultSpecialtyId: "spec-1",
          defaultSpecialtyName: "Clínica Geral",
          defaultRoomId: "room-1",
          defaultRoomName: "Consultório 1",
          worksToday: true,
          hasConfiguredSchedule: true,
          slotDurationMinutes: 30,
          totalSlots: slots.length,
          bookedSlots: booked,
          freeSlots: free,
          slots: serialized,
          offGridAppointments: [],
        },
      ],
    },
  };
}

/** The catalog the booking dialog needs: the grid's professional, specialty and room. */
export const CATALOG: ClinicCatalogDto = {
  specialties: [
    {
      id: "spec-1",
      code: "CLINICA_GERAL",
      namePt: "Clínica Geral",
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
    },
  ],
  rooms: [{ id: "room-1", code: "C1", namePt: "Consultório 1", roomType: "GENERAL" }],
  professionals: [
    {
      id: PROFESSIONAL_ID,
      userId: "0193a1b2-0000-7000-8000-000000000014",
      displayName: "Dr. João Chang",
      councilType: "CRM",
      councilNumber: "12345",
      councilUf: "BA",
      defaultRoomId: "room-1",
      signatureTitlePt: "Médico",
      specialtyIds: ["spec-1"],
    },
  ],
};

/** Serves `grids(date)` for the day grid and an empty list for anything else. */
export function stubAgendaFetch(grids: (date: string) => unknown, today: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const date = url.searchParams.get("date") ?? today;
      const body = url.pathname === "/api/v1/appointments/slots" ? grids(date) : { data: [] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}
