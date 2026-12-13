import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OverviewSection } from "./overview-section";

function metrics(finished: number) {
  return {
    finishedCount: finished,
    inProgressCount: 1,
    waitingCount: 2,
    noShowCount: 0,
    cancelledCount: 0,
    avgWaitMinutes: 12,
    avgConsultationMinutes: null,
  };
}

/** Answers the overview and the daily report; records every URL asked. */
function fakeAdminApi(): string[] {
  const requested: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === "/api/v1/admin/overview") {
        return Response.json({
          data: {
            specialties: [],
            rooms: [],
            todayOperationalCounts: {
              dateBahia: "2026-12-10",
              totalAppointments: 14,
              waiting: 3,
              inProgress: 2,
              finished: 9,
            },
          },
        });
      }
      if (url.startsWith("/api/v1/admin/reports/daily")) {
        return Response.json({
          data: {
            dateBahia: "2026-12-10",
            professionals: [{ professionalId: "p1", professionalName: "Dra. Ana", ...metrics(9) }],
            totals: metrics(9),
          },
        });
      }
      return Response.json({ error: { message: "Indisponível no teste." } }, { status: 503 });
    }),
  );
  return requested;
}

describe("OverviewSection", () => {
  it("shows today's counters and the day's summary per professional with the clinic total", async () => {
    fakeAdminApi();
    render(<OverviewSection />);

    const today = screen.getByRole("region", { name: /Hoje/ });
    expect(await within(today).findByText("14")).toBeDefined();
    expect(within(today).getByText("Agendamentos")).toBeDefined();

    const table = screen.getByRole("table", { name: "Resumo operacional do dia por profissional" });
    const professional = await within(table).findByRole("rowheader", { name: "Dra. Ana" });
    expect(professional.closest("tr")?.textContent).toContain("12 min");
    expect(within(table).getByRole("rowheader", { name: "Total da clínica" })).toBeDefined();
  });
});
