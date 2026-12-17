import { describe, expect, it } from "vitest";
import { privacyNoticeFooterLine } from "./privacy-notice-url";

describe("privacy notice line of the document PDFs' footer", () => {
  it("prints the clinic's notice address on the canonical host", () => {
    expect(privacyNoticeFooterLine("clinica-chang", "app.curadesk.com.br")).toBe(
      "Aviso de privacidade: https://app.curadesk.com.br/privacidade/clinica-chang.",
    );
  });

  it("points to the reception when the platform has no canonical host to print", () => {
    expect(privacyNoticeFooterLine("clinica-chang", null)).toBe(
      "Aviso de privacidade disponível na recepção da clínica.",
    );
  });
});
