import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AgendaItem, AgendaRange } from "@/lib/home/agenda-items";
import { ProfessionalAgenda } from "./professional-agenda";

function appointment(overrides: Partial<AgendaItem>): AgendaItem {
  return {
    appointmentId: "0193a1b2-0000-7000-8000-0000000000f1",
    patientId: "0193a1b2-0000-7000-8000-0000000000a1",
    patientDisplayName: "Maria da Silva",
    scheduledStart: "2026-12-10T12:00:00.000Z",
    scheduledEnd: "2026-12-10T12:30:00.000Z",
    status: "SCHEDULED",
    appointmentType: "FOLLOW_UP",
    receptionNote: null,
    specialtyName: "Clínica Geral",
    hasTriage: false,
    ...overrides,
  };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** `GET /api/v1/agenda` answering from `byRange`, which the test may change between loads. */
function fakeAgendaApi(byRange: Record<AgendaRange, readonly AgendaItem[]>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const range = url.searchParams.get("range") === "WEEK" ? "WEEK" : "TODAY";
      return json({
        data: {
          range,
          fromDate: range === "WEEK" ? "2026-12-07" : "2026-12-10",
          toDate: range === "WEEK" ? "2026-12-13" : "2026-12-10",
          items: byRange[range],
        },
      });
    }),
  );
}

describe("ProfessionalAgenda", () => {
  it("shows today's appointments with status, visit type, reception note and triage, then the week", async () => {
    fakeAgendaApi({
      TODAY: [
        appointment({ status: "CHECKED_IN", receptionNote: "Trouxe exames.", hasTriage: true }),
      ],
      WEEK: [
        appointment({}),
        appointment({
          appointmentId: "0193a1b2-0000-7000-8000-0000000000f2",
          patientDisplayName: "José Pereira",
          scheduledStart: "2026-12-12T12:00:00.000Z",
        }),
      ],
    });
    const user = userEvent.setup();

    render(<ProfessionalAgenda refreshToken={0} />);

    const agenda = screen.getByRole("region", { name: "Minha agenda" });
    const today = await within(agenda).findByRole("tabpanel", { name: "Hoje" });
    within(today).getByText("Maria da Silva");
    // Spec 05, D2: the agenda speaks the one status vocabulary (a checked-in appointment "Chegou").
    within(today).getByText("Chegou");
    within(today).getByText("Retorno");
    within(today).getByText("Trouxe exames.");
    within(today).getByText("Triagem feita");

    await user.click(within(agenda).getByRole("tab", { name: "Semana" }));

    const week = await within(agenda).findByRole("tabpanel", { name: "Semana" });
    await within(week).findByText("José Pereira");
    // The day headings read as a pt-BR date, in sentence case, not "Sábado, 12/12".
    within(week).getByRole("heading", { name: "Sábado, 12 de dezembro" });
    expect(within(agenda).getByRole("tab", { name: "Semana" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("announces a patient who checks in after the agenda was loaded", async () => {
    const byRange: Record<AgendaRange, readonly AgendaItem[]> = {
      TODAY: [appointment({})],
      WEEK: [],
    };
    fakeAgendaApi(byRange);

    const { rerender } = render(<ProfessionalAgenda refreshToken={0} />);
    await screen.findByText("Maria da Silva");
    expect(screen.getByRole("status").textContent).toBe("");

    byRange.TODAY = [appointment({ status: "CHECKED_IN" })];
    rerender(<ProfessionalAgenda refreshToken={1} />);

    await screen.findByText("Chegou");
    expect(screen.getByRole("status").textContent).toContain("Maria da Silva chegou");
  });
});
