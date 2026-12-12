import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { AgendaPanel } from "./agenda-panel";
import { CATALOG, dayGrid, stubAgendaFetch } from "./agenda-panel.fixtures";
import { getTodayBahiaIso } from "./types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/recepcao/agenda",
  useSearchParams: () => new URLSearchParams(),
}));

describe("Agenda notices (QA 06/08)", () => {
  it("drops the notice of the last action when another day is opened", async () => {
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
    await user.click(within(item).getByRole("button", { name: "Check-in" }));
    await screen.findByText(/^Check-in realizado! Ana Hoje/);

    await user.click(screen.getByRole("button", { name: "Próximo dia" }));

    await waitFor(() => {
      expect(screen.queryByText(/^Check-in realizado!/)).toBeNull();
    });
  });
});
