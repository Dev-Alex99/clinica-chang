import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { PublicPageShell } from "./public-page-shell";

describe("PublicPageShell", () => {
  it("heads the page with the issuing clinic and says the platform sent it", async () => {
    const { container } = render(
      <PublicPageShell clinicName="Clínica Aurora" platformName="CuraDesk">
        <h1>Pré-cadastro do paciente</h1>
      </PublicPageShell>,
    );

    expect(screen.getByRole("banner").textContent).toBe("Clínica Aurora");
    expect(screen.getByRole("contentinfo").textContent).toBe("Enviado por meio do CuraDesk");
    screen.getByRole("main");
    await expectNoSeriousAxeViolations(container);
  });

  it("links the issuing clinic's privacy notice in the footer", async () => {
    const { container } = render(
      <PublicPageShell
        clinicName="Clínica Aurora"
        platformName="CuraDesk"
        privacyNoticeHref="/privacidade/clinica-aurora"
      >
        <h1>Termo de consentimento</h1>
      </PublicPageShell>,
    );

    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain("Enviado por meio do CuraDesk");
    const link = screen.getByRole("link", { name: "Aviso de Privacidade" });
    expect(link.getAttribute("href")).toBe("/privacidade/clinica-aurora");
    expect(footer.contains(link)).toBe(true);
    await expectNoSeriousAxeViolations(container);
  });

  it("shows the platform's own brand when the link has no clinic", async () => {
    const { container } = render(
      <PublicPageShell clinicName={null} platformName="CuraDesk">
        <h1>Link não encontrado</h1>
      </PublicPageShell>,
    );

    screen.getByRole("img", { name: "CuraDesk" });
    expect(screen.queryByRole("contentinfo")).toBeNull();
    await expectNoSeriousAxeViolations(container);
  });
});
