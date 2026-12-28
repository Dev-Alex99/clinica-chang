import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminSectionNav } from "./admin-section-nav";

const push = vi.hoisted(() => vi.fn<(href: string) => void>());

const navigation = vi.hoisted(() => ({ pathname: "/admin/equipe" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
}));

describe("AdminSectionNav", () => {
  it("links every section and marks the current one as the page", () => {
    render(<AdminSectionNav current="team" />);

    const nav = screen.getByRole("navigation", { name: "Seções da administração" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Visão geral", "/admin"],
      ["Equipe e convites", "/admin/equipe"],
      ["Clínica", "/admin/clinica"],
      ["Consultórios e especialidades", "/admin/consultorios"],
      ["Registro de atividades", "/admin/auditoria"],
      ["Privacidade", "/admin/privacidade"],
    ]);
    expect(
      links
        .filter((link) => link.getAttribute("aria-current") === "page")
        .map((l) => l.textContent),
    ).toEqual(["Equipe e convites"]);
  });

  it("goes to the section chosen in the narrow-screen selector", async () => {
    navigation.pathname = "/admin";
    const user = userEvent.setup();
    render(<AdminSectionNav current="overview" />);

    const select = screen.getByRole("combobox", { name: "Seção" });
    expect(select).toHaveProperty("value", "/admin");
    await user.selectOptions(select, "Registro de atividades");

    expect(push).toHaveBeenCalledWith("/admin/auditoria");
  });
});
