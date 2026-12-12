import { render, screen, within } from "@testing-library/react";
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

function renderAgenda(): void {
  render(
    <ActiveClinicProvider displayName="Clínica Teste">
      <AgendaPanel catalog={CATALOG} />
    </ActiveClinicProvider>,
  );
}

describe("Agenda day grid: free slots (spec 05, ticket 04)", () => {
  it("draws consecutive free slots as one group instead of a row per slot", async () => {
    const today = getTodayBahiaIso();
    stubAgendaFetch(
      (date) =>
        dayGrid(date, [
          { start: "09:00", end: "09:30", status: "OCCUPIED", patient: "Ana Hoje" },
          { start: "09:30", end: "10:00", status: "FREE" },
          { start: "10:00", end: "10:30", status: "FREE" },
          { start: "10:30", end: "11:00", status: "FREE" },
          { start: "11:00", end: "11:30", status: "OCCUPIED", patient: "Bruno Depois" },
        ]),
      today,
    );
    renderAgenda();

    const column = await screen.findByRole("region", { name: "Grade de Dr. João Chang" });
    await within(column).findByText("Ana Hoje");
    expect(within(column).getByText("09:30–11:00 · 3 horários livres")).toBeTruthy();
    expect(within(column).getAllByRole("button", { name: /^Agendar/ })).toHaveLength(1);
  });

  it("proposes the group's first free time when booking from it", async () => {
    const today = getTodayBahiaIso();
    stubAgendaFetch(
      (date) =>
        dayGrid(date, [
          { start: "09:30", end: "10:00", status: "FREE" },
          { start: "10:00", end: "10:30", status: "FREE" },
          { start: "10:30", end: "11:00", status: "FREE" },
        ]),
      today,
    );
    const user = userEvent.setup();
    renderAgenda();

    await user.click(await screen.findByRole("button", { name: "Agendar entre 09:30 e 11:00" }));

    const dialog = await screen.findByRole("dialog", { name: "Agendar horário" });
    const time = within(dialog).getByRole("combobox", { name: "Horário" });
    expect(time).toHaveProperty("value", "09:30");
    expect(
      within(time)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["09:30–10:00", "10:00–10:30", "10:30–11:00"]);
  });
});

describe("Agenda views (spec 05, ticket 04 follow-up)", () => {
  it("keeps the chosen date when switching to Semana or Lista, and drops it again for today", async () => {
    const today = getTodayBahiaIso();
    stubAgendaFetch((date) => dayGrid(date, []), today);
    const user = userEvent.setup();
    renderAgenda();
    const views = screen.getByRole("navigation", { name: "Visualização da agenda" });
    expect(within(views).getByRole("link", { name: "Semana" }).getAttribute("href")).toBe(
      "/recepcao/agenda/semana",
    );

    await user.click(screen.getByRole("button", { name: "Próximo dia" }));

    const next = within(views).getByRole("link", { name: "Semana" }).getAttribute("href") ?? "";
    expect(next).toMatch(/^\/recepcao\/agenda\/semana\?data=\d{4}-\d{2}-\d{2}$/);
    expect(next).not.toContain(today);
    expect(within(views).getByRole("link", { name: "Lista" }).getAttribute("href")).toBe(
      next.replace("/semana", "/lista"),
    );
  });
});
