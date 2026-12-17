import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildPrivacyNotice } from "@/lib/privacy/privacy-notice-content";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { PrivacyNoticeView } from "./privacy-notice-view";

const CLINIC = {
  slug: "clinica-aurora",
  displayName: "Clínica Aurora",
  legalName: "Clínica Aurora Serviços Médicos Ltda",
  cnpj: null,
  address: "Rua A, nº 1 - Salvador - BA",
  city: "Salvador/BA",
  phone: "(71) 3000-0000",
  email: null,
  dpoName: null,
  dpoEmail: null,
  dpoPhone: null,
};

describe("PrivacyNoticeView", () => {
  it("renders the clinic's notice with its sections and the clinic's contact in place of an encarregado", async () => {
    const { container } = render(
      <PrivacyNoticeView notice={buildPrivacyNotice(CLINIC, "CuraDesk")} />,
    );

    screen.getByRole("heading", {
      level: 1,
      name: "Aviso de Privacidade para Pacientes — Clínica Aurora",
    });
    screen.getByRole("heading", { level: 2, name: "11. Seus direitos (art. 18 da LGPD)" });
    screen.getByText("Telefone/WhatsApp: (71) 3000-0000");
    expect(container.textContent).not.toMatch(/\[|\]|E-mail:/);
    expect(container.textContent).not.toContain("CNPJ");
    await expectNoSeriousAxeViolations(container);
  });
});
