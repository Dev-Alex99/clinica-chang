import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthActor } from "@/lib/auth/roles";
import { DoctorQueueClient } from "./doctor-queue-client";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000011";
const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000013";

const doctor: AuthActor = {
  userId: "0193a1b2-0000-7000-8000-000000000014",
  roles: ["DOCTOR"],
  activeRole: "DOCTOR",
  isActive: true,
  professionalId: PROFESSIONAL_ID,
  councilType: "CRM",
  councilNumber: "12345",
  councilActive: true,
};

/** An encounter exactly as `GET /api/v1/encounters` serializes it. */
const waitingEncounter = {
  id: ENCOUNTER_ID,
  appointmentId: null,
  patientId: "0193a1b2-0000-7000-8000-000000000012",
  patientDisplayName: "Maria da Silva",
  patientAgeLabel: "36 anos",
  appointmentType: "WALK_IN",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: PROFESSIONAL_ID,
  professionalName: "Dr. João Chang",
  specialtyId: "0193a1b2-0000-7000-8000-000000000015",
  specialtyCode: "CLINICA_GERAL",
  specialtyName: "Clínica Geral",
  roomId: "0193a1b2-0000-7000-8000-000000000016",
  roomCode: "C1",
  roomName: "Consultório 1",
  queueNumber: "N001",
  priorityLevel: "NORMAL",
  status: "WAITING",
  checkedInAt: "2026-12-10T12:00:00.000Z",
  calledAt: null,
  startedAt: null,
  finishedAt: null,
  checkedInBy: "0193a1b2-0000-7000-8000-000000000017",
  version: 1,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** A request on a half-open connection: no answer ever comes, only the abort ends it. */
function neverAnswered(init: RequestInit | undefined): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(init.signal?.reason);
    });
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("DoctorQueueClient on a connection that never answers", () => {
  it("releases the call button and says the connection took too long after 30 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input).endsWith("/transition")) {
          return neverAnswered(init);
        }
        return jsonResponse({ data: [waitingEncounter] });
      }),
    );
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

    render(<DoctorQueueClient actor={doctor} />);
    const callButton = await screen.findByRole("button", { name: "Chamar Maria da Silva" });
    await user.click(callButton);
    expect(callButton.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(screen.queryByText(/A conexão demorou demais/)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    const alert = await screen.findByRole("alert");
    within(alert).getByText("A conexão demorou demais. Verifique a rede e tente novamente.");
    expect(
      screen.getByRole("button", { name: "Chamar Maria da Silva" }).hasAttribute("disabled"),
    ).toBe(false);
  });
});
