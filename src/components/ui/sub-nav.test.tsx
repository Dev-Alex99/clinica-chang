import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { SubNav } from "./sub-nav";

const navigation = vi.hoisted(() => ({ pathname: "/recepcao" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

const ITEMS = [
  { href: "/recepcao", label: "Sala de espera" },
  { href: "/recepcao/agenda", label: "Agenda" },
  { href: "/recepcao/pacientes", label: "Pacientes" },
];

describe("SubNav", () => {
  beforeEach(() => {
    navigation.pathname = "/recepcao";
  });

  it("is a named navigation of links, not tabs", () => {
    render(<SubNav label="Recepção" items={ITEMS} />);

    expect(screen.getByRole("navigation", { name: "Recepção" })).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("marks the current page with aria-current", () => {
    render(<SubNav label="Recepção" items={ITEMS} />);

    expect(screen.getByRole("link", { name: "Sala de espera" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: "Agenda" }).getAttribute("aria-current")).toBeNull();
  });

  it("marks the most specific section for a nested route", () => {
    navigation.pathname = "/recepcao/agenda/semana";

    render(<SubNav label="Recepção" items={ITEMS} />);

    expect(screen.getByRole("link", { name: "Agenda" }).getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByRole("link", { name: "Sala de espera" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("carries the query to every link, so switching views keeps the date and the filter", () => {
    navigation.pathname = "/recepcao/agenda/semana";

    render(
      <SubNav
        label="Visualização da agenda"
        items={[
          { href: "/recepcao/agenda", label: "Dia" },
          { href: "/recepcao/agenda/semana", label: "Semana" },
        ]}
        query={{ data: "2026-12-14", profissional: "" }}
      />,
    );

    expect(screen.getByRole("link", { name: "Dia" }).getAttribute("href")).toBe(
      "/recepcao/agenda?data=2026-12-14",
    );
    const week = screen.getByRole("link", { name: "Semana" });
    expect(week.getAttribute("href")).toBe("/recepcao/agenda/semana?data=2026-12-14");
    expect(week.getAttribute("aria-current")).toBe("page");
  });

  it("stacks its links down the side when vertical, still as navigation", async () => {
    navigation.pathname = "/recepcao/agenda";

    const { container } = render(<SubNav label="Recepção" items={ITEMS} orientation="vertical" />);

    const list = screen.getByRole("list");
    expect(list.className).toContain("flex-col");
    expect(screen.getByRole("link", { name: "Agenda" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("tab")).toBeNull();
    await expectNoSeriousAxeViolations(container);
  });
});
