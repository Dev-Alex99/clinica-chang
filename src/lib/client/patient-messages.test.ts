import { describe, expect, it } from "vitest";
import {
  appointmentConfirmationMessage,
  attendanceDeclarationText,
  buildWhatsAppBrazilDigits,
  consentLinkMessage,
  documentLinkMessage,
  onboardingLinkMessage,
  whatsAppHref,
} from "./patient-messages";

const CLINIC = "Clínica Aurora";

describe("messages sent to patients name the clinic that sends them", () => {
  it("asks the patient to fill in the pre-registration of the clinic", () => {
    expect(onboardingLinkMessage(CLINIC, "Ana", "https://x.test/cadastro/t")).toBe(
      "Olá, Ana! Tudo bem? Para agilizar seu atendimento na Clínica Aurora, preencha seu pré-cadastro pelo link seguro abaixo:\nhttps://x.test/cadastro/t\n\nO link é de uso único e válido por 24 horas.",
    );
    expect(onboardingLinkMessage(CLINIC, "  ", "u")).toMatch(
      /^Olá! Tudo bem\? Para agilizar seu atendimento na Clínica Aurora/,
    );
  });

  it("confirms an appointment in the clinic", () => {
    expect(appointmentConfirmationMessage(CLINIC, "Ana", "10/12/2026", "09:30", "Dr. Rui")).toBe(
      "Olá, Ana! Confirmamos sua consulta na Clínica Aurora em 10/12/2026 às 09:30 com Dr. Rui?",
    );
  });

  it("shares a released document of the clinic, protected by the CPF", () => {
    expect(documentLinkMessage(CLINIC, "Receita", "https://x.test/documento/t", "Ana")).toBe(
      "Olá, Ana! Seu documento (Receita) da Clínica Aurora está disponível no link seguro abaixo:\nhttps://x.test/documento/t\n\nPara abrir o PDF, informe os 4 últimos dígitos do seu CPF.",
    );
    expect(documentLinkMessage(CLINIC, "Atestado", "https://x.test/d", null)).toBe(
      "Olá! Segue o link protegido do seu documento (Atestado) da Clínica Aurora. Para abrir o PDF, informe os 4 últimos dígitos do seu CPF: https://x.test/d",
    );
  });

  it("sends a consent term of the clinic to sign", () => {
    expect(consentLinkMessage(CLINIC, "TCLE Ultrassom", "https://x.test/termo/t")).toBe(
      'Olá! Segue o link para leitura e assinatura digital do termo "TCLE Ultrassom" da Clínica Aurora: https://x.test/termo/t',
    );
  });

  it("declares attendance at the clinic, with the time range only when both ends are given", () => {
    expect(
      attendanceDeclarationText(CLINIC, "Ana", "10/12/2026", { start: " 09:00", end: "10:00 " }),
    ).toBe(
      "Declaro, para os devidos fins, que Ana compareceu a atendimento psicológico clínico nesta unidade (Clínica Aurora) na data de 10/12/2026, no período das 09:00 às 10:00, permanecendo sob acompanhamento profissional.",
    );
    expect(
      attendanceDeclarationText(CLINIC, "Ana", "10/12/2026", { start: "09:00", end: "" }),
    ).toBe(
      "Declaro, para os devidos fins, que Ana compareceu a atendimento psicológico clínico nesta unidade (Clínica Aurora) na data de 10/12/2026, permanecendo sob acompanhamento profissional.",
    );
  });
});

describe("WhatsApp links", () => {
  it("adds Brazil's country code to a 10 or 11 digit phone", () => {
    expect(buildWhatsAppBrazilDigits("(73) 99876-5432")).toBe("5573998765432");
    expect(buildWhatsAppBrazilDigits("73 3283-1000")).toBe("557332831000");
    expect(buildWhatsAppBrazilDigits("5573998765432")).toBe("5573998765432");
  });

  it("opens a chat with the phone when it has one, and lets the user pick a contact otherwise", () => {
    expect(whatsAppHref("(73) 99876-5432", "Olá & até")).toBe(
      "https://wa.me/5573998765432?text=Ol%C3%A1%20%26%20at%C3%A9",
    );
    expect(whatsAppHref("", "Olá")).toBe("https://wa.me/?text=Ol%C3%A1");
  });
});
