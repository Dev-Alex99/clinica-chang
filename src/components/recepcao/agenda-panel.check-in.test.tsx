import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { AgendaPanel } from "./agenda-panel";
import { addDays, CATALOG, dayGrid, stubAgendaFetch } from "./agenda-panel.fixtures";
import { getTodayBahiaIso } from "./types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/recepcao/agenda",
  useSearchParams: () => new URLSearchParams(),
}));

describe("Agenda check-in (spec 03, backlog candidate of D3)", () => {
  it("offers Check-in for today's confirmed appointment but not for tomorrow's", async () => {
    const today = getTodayBahiaIso();
    const tomorrow = addDays(today, 1);
    stubAgendaFetch(
      (date) =>
        dayGrid(date, [
          {
            start: "09:00",
            end: "09:30",
            status: "OCCUPIED",
            patient: date === tomorrow ? "Bruno Amanhã" : "Ana Hoje",
          },
        ]),
      today,
    );
    const user = userEvent.setup();
    render(
      <ActiveClinicProvider displayName="Clínica Teste">
        <AgendaPanel catalog={CATALOG} />
      </ActiveClinicProvider>,
    );

    const todayItem = await screen.findByRole("listitem", { name: "09:00 Ana Hoje" });
    within(todayItem).getByText("Confirmado");
    within(todayItem).getByRole("button", { name: "Check-in" });

    await user.click(screen.getByRole("button", { name: "Próximo dia" }));
    const tomorrowItem = await screen.findByRole("listitem", { name: "09:00 Bruno Amanhã" });
    expect(within(tomorrowItem).queryByRole("button", { name: "Check-in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check-in" })).toBeNull();
  });

  it("checks today's confirmed patient in and says they went to the waiting room", async () => {
    const today = getTodayBahiaIso();
    stubAgendaFetch(
      (date) =>
        dayGrid(date, [{ start: "09:00", end: "09:30", status: "OCCUPIED", patient: "Ana Hoje" }]),
      today,
    );
    const user = userEvent.setup();
    render(
      <ActiveClinicProvider displayName="Clínica Teste">
        <AgendaPanel catalog={CATALOG} />
      </ActiveClinicProvider>,
    );

    const item = await screen.findByRole("listitem", { name: "09:00 Ana Hoje" });
    await user.selectOptions(
      within(item).getByRole("combobox", { name: "Prioridade de check-in de Ana Hoje" }),
      "PRIORITY_LEGAL",
    );
    await user.click(within(item).getByRole("button", { name: "Check-in" }));

    const notice = await screen.findByText(/^Check-in realizado! Ana Hoje/);
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(notice.textContent).toContain("Prioritário (Lei)");
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toBe("/api/v1/encounters");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      appointmentId: `appt-${today}-09:00`,
      priorityLevel: "PRIORITY_LEGAL",
      roomId: "room-1",
    });
  });
});
