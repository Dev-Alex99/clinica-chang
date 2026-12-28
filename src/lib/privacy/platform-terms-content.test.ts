import { describe, expect, it } from "vitest";
import {
  buildPlatformTerms,
  CURRENT_PLATFORM_TERMS_VERSION,
  PLATFORM_TERMS_ACCEPTANCE_LABEL,
  platformTermsText,
} from "./platform-terms-content";

describe("platform-terms-content", () => {
  it("exposes the current draft version and fills platform settings without leftover placeholders", () => {
    expect(CURRENT_PLATFORM_TERMS_VERSION).toBe("0.1-2026-12-28");
    expect(PLATFORM_TERMS_ACCEPTANCE_LABEL).toBe(
      "Li e concordo com os Termos de Uso da Plataforma",
    );

    const terms = buildPlatformTerms("CuraDesk", "privacidade@curadesk.com.br");
    expect(terms.version).toBe(CURRENT_PLATFORM_TERMS_VERSION);
    expect(terms.versionLabel).toContain("0.1");
    expect(terms.draftNotice).toContain("0.1");
    expect(terms.sections).toHaveLength(12);

    const text = platformTermsText(terms);
    expect(text).toContain("CuraDesk");
    expect(text).toContain("privacidade@curadesk.com.br");
    expect(text).toContain("1. Papéis");
    expect(text).toContain("12. Lei e foro");
    expect(text).not.toMatch(/\[|\]|RAZÃO SOCIAL|E-MAIL DE SEGURANÇA|E-MAIL DO ENCARREGADO/);
  });

  it("uses the configured platform name rather than hardcoding a clinic name", () => {
    const terms = buildPlatformTerms("PlataformaExemplo", "dpo@exemplo.com.br");
    const text = platformTermsText(terms);

    expect(text).toContain("PlataformaExemplo");
    expect(text).toContain("dpo@exemplo.com.br");
    expect(text).not.toContain("CuraDesk");
    expect(text).not.toMatch(/Clínica Chang/i);
  });
});
