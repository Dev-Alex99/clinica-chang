import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
});
