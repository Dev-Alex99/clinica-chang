import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { PrivacyNoticesIndex } from "./privacy-notices-index";

describe("PrivacyNoticesIndex (/privacidade)", () => {
  it("explains where each clinic's notice is found and names no clinic", async () => {
    const { container } = render(
      <PrivacyNoticesIndex platformName="CuraDesk" contactEmail="privacidade@curadesk.com.br" />,
    );

    screen.getByRole("heading", { level: 1, name: "Avisos de Privacidade" });
    const text = container.textContent ?? "";
    expect(text).toContain("Cada clínica que usa o CuraDesk");
    expect(text).toContain("link de pré-cadastro");
    expect(text).toContain("documentos emitidos");
    expect(text).toContain("operador");
    // The customer list of the platform is not public: no link leads to a clinic's notice.
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(["mailto:privacidade@curadesk.com.br"]);
    expect(screen.queryByRole("list")).toBeNull();
    await expectNoSeriousAxeViolations(container);
  });
});
