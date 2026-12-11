import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { AgendaPanel } from "./agenda-panel";
import { getTodayBahiaIso } from "./types";

const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000013";

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A day grid with one confirmed 09:00 appointment on `date`, as `GET /api/v1/appointments/slots` serializes it. */
function dayGrid(date: string, patientDisplayName: string) {
  const appointment = {
    id: `appt-${date}`,
    patientId: "0193a1b2-0000-7000-8000-000000000012",
    patientDisplayName,
    professionalId: PROFESSIONAL_ID,
    specialtyId: "spec-1",
    specialtyName: "Clínica Geral",
    roomId: "room-1",
    roomName: "Consultório 1",
    scheduledStart: `${date}T12:00:00.000Z`,
    scheduledEnd: `${date}T12:30:00.000Z`,
    startLabel: "09:00",
    endLabel: "09:30",
    appointmentType: "FIRST_VISIT",
    status: "CONFIRMED",
    isWalkIn: false,
    isEncaixe: false,
    notes: null,
    version: 1,
  };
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
          totalSlots: 1,
          bookedSlots: 1,
          freeSlots: 0,
          slots: [
            {
              startIso: appointment.scheduledStart,
              endIso: appointment.scheduledEnd,
              startLabel: "09:00",
              endLabel: "09:30",
              roomId: "room-1",
              status: "OCCUPIED",
              appointments: [appointment],
            },
          ],
          offGridAppointments: [],
        },
      ],
    },
  };
}

describe("Agenda check-in (spec 03, backlog candidate of D3)", () => {
  it("offers Check-in for today's confirmed appointment but not for tomorrow's", async () => {
    const today = getTodayBahiaIso();
    const tomorrow = addDays(today, 1);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input), "http://localhost");
        const date = url.searchParams.get("date") ?? today;
        const body =
          url.pathname === "/api/v1/appointments/slots"
            ? dayGrid(date, date === tomorrow ? "Bruno Amanhã" : "Ana Hoje")
            : { data: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const user = userEvent.setup();
    render(
      <ActiveClinicProvider displayName="Clínica Teste">
        <AgendaPanel catalog={{ specialties: [], rooms: [], professionals: [] }} />
      </ActiveClinicProvider>,
    );

    const todayCard = (await screen.findByText("Ana Hoje")).closest("div.rounded-lg");
    if (!(todayCard instanceof HTMLElement)) {
      throw new Error("today's appointment card not found");
    }
    within(todayCard).getByRole("button", { name: "Check-in" });

    await user.click(screen.getByRole("button", { name: "Amanhã" }));
    const tomorrowCard = (await screen.findByText("Bruno Amanhã")).closest("div.rounded-lg");
    if (!(tomorrowCard instanceof HTMLElement)) {
      throw new Error("tomorrow's appointment card not found");
    }
    expect(within(tomorrowCard).queryByRole("button", { name: "Check-in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check-in" })).toBeNull();
  });
});
