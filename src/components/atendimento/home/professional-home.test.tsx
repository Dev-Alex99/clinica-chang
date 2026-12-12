import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AuthActor } from "@/lib/auth/roles";
import { ProfessionalHome } from "./professional-home";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000071";
const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000072";

const psychologist: AuthActor = {
  userId: "0193a1b2-0000-7000-8000-000000000073",
  roles: ["PSYCHOLOGIST"],
  activeRole: "PSYCHOLOGIST",
  isActive: true,
  professionalId: PROFESSIONAL_ID,
  councilType: "CRP",
  councilNumber: "06/12345",
  councilActive: true,
};

/** A psychology session in progress, exactly as `GET /api/v1/encounters` serializes it. */
const session = {
  id: ENCOUNTER_ID,
  appointmentId: null,
  patientId: "0193a1b2-0000-7000-8000-000000000074",
  patientDisplayName: "Clara Nunes",
  patientAgeLabel: "29 anos",
  appointmentType: "FOLLOW_UP",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: PROFESSIONAL_ID,
  professionalName: "Psic. Ana Ribeiro",
  specialtyId: "0193a1b2-0000-7000-8000-000000000075",
  specialtyCode: "PSICOLOGIA",
  specialtyName: "Psicologia",
  roomId: "0193a1b2-0000-7000-8000-000000000076",
  roomCode: "P1",
  roomName: "Sala de Psicologia",
  queueNumber: "P001",
  priorityLevel: "NORMAL",
  status: "IN_PROGRESS",
  checkedInAt: "2026-12-10T12:00:00.000Z",
  calledAt: "2026-12-10T12:10:00.000Z",
  startedAt: "2026-12-10T12:11:00.000Z",
  finishedAt: null,
  checkedInBy: "0193a1b2-0000-7000-8000-000000000077",
  version: 3,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:11:00.000Z",
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const EMPTY_INBOX = {
  items: [],
  counts: {
    UNSIGNED_DRAFT: 0,
    EXAM_RESULT_TO_REVIEW: 0,
    PENDING_CONSENT: 0,
    INCOMING_REFERRAL: 0,
    UNSIGNED_PSYCHOLOGY_DRAFT: 0,
  },
  total: 0,
};

/** Words that only belong to the medical side of the clinic. */
const MEDICAL_WORDS =
  /clínico|SOAP|receita|imunoterapia|triagem|sinais vitais|exame|atestado|CID|prescri/i;

describe("ProfessionalHome (Início)", () => {
  it("shows a psychologist her sessions, agenda and pendências with nothing medical", async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        requested.push(url);
        if (url.startsWith("/api/v1/encounters")) return jsonResponse({ data: [session] });
        if (url.startsWith("/api/v1/agenda")) {
          return jsonResponse({
            data: { range: "TODAY", fromDate: "2026-12-10", toDate: "2026-12-10", items: [] },
          });
        }
        if (url.startsWith("/api/v1/inbox")) return jsonResponse({ data: EMPTY_INBOX });
        return new Response(null, { status: 404 });
      }),
    );

    const { container } = render(<ProfessionalHome actor={psychologist} />);

    screen.getByRole("heading", { level: 1, name: "Início" });
    const current = await screen.findByRole("region", { name: "Atendimento atual" });
    const open = await within(current).findByRole("link", {
      name: "Abrir prontuário psicológico de Clara Nunes",
    });
    expect(open.getAttribute("href")).toBe(`/atendimento/${ENCOUNTER_ID}/psicologia`);
    await screen.findByText("Nenhuma consulta agendada para hoje.");
    await screen.findByText("Nenhuma pendência.");

    expect(container.textContent).not.toMatch(MEDICAL_WORDS);
    expect(requested.some((url) => url.includes("immunotherapy"))).toBe(false);
  });
});
