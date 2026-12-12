import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ClinicCatalogDto } from "./types";
import { useAppointmentCheckIn } from "./use-appointment-check-in";
import type { CheckInAppointment, CheckInOutcome } from "./use-appointment-check-in";

const ROOM_1 = "0193a1b2-0000-7000-8000-000000000001";
const ROOM_2 = "0193a1b2-0000-7000-8000-000000000002";
const PROF_WITH_ROOM = "0193a1b2-0000-7000-8000-0000000000a1";
const PROF_WITHOUT_ROOM = "0193a1b2-0000-7000-8000-0000000000a2";

function professional(id: string, defaultRoomId: string | null) {
  return {
    id,
    userId: `user-${id}`,
    displayName: `Dr. ${id.slice(-2)}`,
    councilType: "CRM" as const,
    councilNumber: "12345",
    councilUf: "BA",
    defaultRoomId,
    signatureTitlePt: "Dr. Teste — CRM-BA 12345",
    specialtyIds: [],
  };
}

const CATALOG: ClinicCatalogDto = {
  specialties: [],
  rooms: [
    { id: ROOM_1, code: "C1", namePt: "Consultório 01", roomType: "GENERAL" },
    { id: ROOM_2, code: "C2", namePt: "Consultório 02", roomType: "GENERAL" },
  ],
  professionals: [professional(PROF_WITH_ROOM, ROOM_2), professional(PROF_WITHOUT_ROOM, null)],
};

const checkInBodySchema = z.object({
  appointmentId: z.string(),
  priorityLevel: z.string(),
  roomId: z.string(),
});

/** In-memory stand-in for `POST /api/v1/encounters`; records each check-in body it receives. */
function fakeEncountersApi() {
  const postedBodies: z.infer<typeof checkInBodySchema>[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input) !== "/api/v1/encounters" || init?.method !== "POST") {
      return new Response(null, { status: 404 });
    }
    if (typeof init.body === "string") {
      postedBodies.push(checkInBodySchema.parse(JSON.parse(init.body)));
    }
    return new Response(JSON.stringify({ data: { id: "encounter-1" } }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { postedBodies };
}

function CheckInHarness({
  appointment,
  onSettled,
}: {
  readonly appointment: CheckInAppointment;
  readonly onSettled: (outcome: CheckInOutcome) => void;
}) {
  const checkIn = useAppointmentCheckIn({
    catalog: CATALOG,
    onSettled: (_appointment, _priority, outcome) => onSettled(outcome),
  });
  return (
    <>
      <button type="button" onClick={() => checkIn.requestCheckIn(appointment, "NORMAL")}>
        Check-in
      </button>
      {checkIn.roomPicker}
    </>
  );
}

function appointmentFor(professionalId: string, roomId: string | null): CheckInAppointment {
  return {
    id: "0193a1b2-0000-7000-8000-0000000000f1",
    patientDisplayName: "Maria das Dores",
    professionalId,
    roomId,
  };
}

describe("appointment check-in room", () => {
  it("asks for a room when neither the appointment nor the professional has one, and only then checks in", async () => {
    const user = userEvent.setup();
    const api = fakeEncountersApi();
    const onSettled = vi.fn<(outcome: CheckInOutcome) => void>();
    render(
      <CheckInHarness
        appointment={appointmentFor(PROF_WITHOUT_ROOM, null)}
        onSettled={onSettled}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Check-in" }));

    const dialog = screen.getByRole("dialog", { name: "Selecione o consultório" });
    expect(dialog).toBeTruthy();
    const roomSelect = screen.getByRole("combobox", { name: "Consultório" });
    expect(roomSelect).toBeInstanceOf(HTMLSelectElement);
    expect(roomSelect instanceof HTMLSelectElement ? roomSelect.value : null).toBe("");

    await user.click(screen.getByRole("button", { name: "Fazer check-in" }));
    expect(api.postedBodies).toEqual([]);
    expect(roomSelect.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getAllByText("Selecione uma opção.").length).toBeGreaterThan(0);

    await user.selectOptions(roomSelect, "Consultório 01");
    await user.click(screen.getByRole("button", { name: "Fazer check-in" }));

    await vi.waitFor(() => {
      expect(onSettled).toHaveBeenCalledWith({ ok: true });
    });
    expect(api.postedBodies).toEqual([
      {
        appointmentId: "0193a1b2-0000-7000-8000-0000000000f1",
        priorityLevel: "NORMAL",
        roomId: ROOM_1,
      },
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancelling the room selector sends nothing", async () => {
    const user = userEvent.setup();
    const api = fakeEncountersApi();
    const onSettled = vi.fn<(outcome: CheckInOutcome) => void>();
    render(
      <CheckInHarness
        appointment={appointmentFor(PROF_WITHOUT_ROOM, null)}
        onSettled={onSettled}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Check-in" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.postedBodies).toEqual([]);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("uses the appointment's room without asking", async () => {
    const user = userEvent.setup();
    const api = fakeEncountersApi();
    const onSettled = vi.fn<(outcome: CheckInOutcome) => void>();
    render(
      <CheckInHarness appointment={appointmentFor(PROF_WITH_ROOM, ROOM_1)} onSettled={onSettled} />,
    );

    await user.click(screen.getByRole("button", { name: "Check-in" }));

    await vi.waitFor(() => {
      expect(onSettled).toHaveBeenCalledWith({ ok: true });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.postedBodies.map((body) => body.roomId)).toEqual([ROOM_1]);
  });

  it("falls back to the professional's default room without asking", async () => {
    const user = userEvent.setup();
    const api = fakeEncountersApi();
    const onSettled = vi.fn<(outcome: CheckInOutcome) => void>();
    render(
      <CheckInHarness appointment={appointmentFor(PROF_WITH_ROOM, null)} onSettled={onSettled} />,
    );

    await user.click(screen.getByRole("button", { name: "Check-in" }));

    await vi.waitFor(() => {
      expect(onSettled).toHaveBeenCalledWith({ ok: true });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.postedBodies.map((body) => body.roomId)).toEqual([ROOM_2]);
  });
});
