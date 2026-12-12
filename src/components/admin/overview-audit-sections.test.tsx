import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AuditSection } from "./audit-section";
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

/** Answers the overview, the daily report and the audit trail; records every URL asked. */
function fakeAdminApi(auditTotal = 60): string[] {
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
      if (url.startsWith("/api/v1/admin/audit-logs")) {
        const offset = Number(new URL(url, "http://local").searchParams.get("offset"));
        return Response.json({
          data: [
            {
              id: "0193a1b2-0000-7000-8000-0000000000e1",
              actorRole: "ADMIN",
              actorName: "Ana Admin",
              actorEmail: "ana@clinica.com.br",
              action: "USER_CREATED",
              resourceType: "USER",
              ipAddress: "10.0.0.1",
              createdAt: "2026-12-10T12:00:00.000Z",
            },
          ],
          pagination: { total: auditTotal, limit: 25, offset },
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

describe("AuditSection", () => {
  it("pages through the trail and starts again from the first page when a filter changes", async () => {
    const requested = fakeAdminApi();
    const user = userEvent.setup();
    render(<AuditSection />);

    expect(await screen.findByText("Exibindo 1–1 de 60 eventos")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Próxima" }));
    expect(await screen.findByText("Exibindo 26–26 de 60 eventos")).toBeDefined();

    await user.selectOptions(screen.getByRole("combobox", { name: "Área" }), "patient");
    expect(await screen.findByText("Exibindo 1–1 de 60 eventos")).toBeDefined();
    const last = requested.filter((url) => url.startsWith("/api/v1/admin/audit-logs")).at(-1);
    expect(last).toBe("/api/v1/admin/audit-logs?limit=25&offset=0&resourceType=patient");
  });
});
