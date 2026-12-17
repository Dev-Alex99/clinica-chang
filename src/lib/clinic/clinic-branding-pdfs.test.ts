import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics } from "@/db/schema";
import { renderConsentTermPdfBytes } from "@/lib/consents/consent-pdf";
import { renderClinicalDocumentPdfBytes } from "@/lib/documents/pdf-renderer";
import { renderPaymentReceiptPdf } from "@/lib/finance/receipt-pdf";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { getClinicBranding, toClinicContactBlock } from "./clinic-branding";
import type { ClinicBranding } from "./clinic-branding";

const SIGNATURE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** The CNPJ clinic nº 1 prints; no other clinic's PDF may carry it. */
const LEGACY_CNPJ = "51.534.778/0001-11";

const patient = {
  fullName: "Maria Fernanda Souza",
  socialName: null,
  cpf: "52998224725",
  birthDate: "1990-05-14",
};
const professional = {
  fullName: "Dra. Helena Souza",
  signatureTitlePt: "Médica",
  councilType: "CRM",
  councilNumber: "12345",
  councilUf: "BA",
  rqeNumber: null,
};

describe("every PDF carries the branding of the clinic that issues it (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let brandingB: ClinicBranding;
  let brandingWithoutCnpj: ClinicBranding;

  beforeAll(async () => {
    databases = openTestDatabases();
    const clinicB = await createTestClinic(databases);
    await databases.owner
      .update(clinics)
      .set({
        displayName: "Clínica Beta",
        cnpj: "11.222.333/0001-81",
        addressStreet: "Rua Beta",
        addressNumber: "7",
        city: "Ilhéus",
        addressUf: "BA",
      })
      .where(eq(clinics.id, clinicB.clinicId));
    brandingB = await clinicB.scope.run((tx) => getClinicBranding(tx));

    const clinicWithoutCnpj = await createTestClinic(databases);
    brandingWithoutCnpj = await clinicWithoutCnpj.scope.run((tx) => getClinicBranding(tx));
  });

  afterAll(async () => {
    await databases.end();
  });

  function receipt(branding: ClinicBranding) {
    return renderPaymentReceiptPdf({
      receiptNumber: "REC-20261210-0001",
      serviceName: "Consulta particular",
      amountCents: 15000,
      paymentMethod: "PIX",
      status: "PAID",
      notes: null,
      paidAt: new Date("2026-12-10T13:00:00.000Z"),
      patient,
      receivedByName: "Recepção",
      clinic: toClinicContactBlock(branding),
    });
  }

  function consentTerm(branding: ClinicBranding) {
    return renderConsentTermPdfBytes({
      consentId: "00000000-0000-7000-8000-00000000c0de",
      templateKey: "PROCEDIMENTO_GERAL",
      title: "Termo de Consentimento",
      bodyText: "Declaro que fui informada sobre o procedimento.",
      signerName: patient.fullName,
      signerRole: null,
      signerCpf: patient.cpf,
      signerIdentityVerified: true,
      signerIp: "127.0.0.1",
      signatureDataUrl: SIGNATURE_PNG,
      contentHash: "a".repeat(64),
      signedAt: new Date("2026-12-10T13:00:00.000Z"),
      patient,
      professional,
      clinic: toClinicContactBlock(branding),
    });
  }

  it("prints the issuing clinic's name, CNPJ and address on the prescription, the receipt and the TCLE", async () => {
    const prescription = await renderClinicalDocumentPdfBytes({
      documentType: "PRESCRIPTION",
      verificationCode: `${brandingB.verificationPrefix}-1A2B-3C4D-5E6F`,
      issuedAt: new Date("2026-12-10T13:00:00.000Z"),
      clinic: brandingB,
      patient,
      professional,
      payload: {
        body: "Tomar conforme orientação.",
        items: [{ medication: "Loratadina 10mg", frequency: "1x ao dia" }],
      },
    });

    for (const pdf of [prescription, await receipt(brandingB), await consentTerm(brandingB)]) {
      const text = await extractPdfRawStreamText(pdf);
      expect(text).toContain("Clínica Beta");
      expect(text).toContain("11.222.333/0001-81");
      expect(text).toContain("Rua Beta, nº 7");
      expect(text).not.toContain(LEGACY_CNPJ);
    }
  });

  it("prints where the issuing clinic's privacy notice is in the document's footer", async () => {
    expect(brandingB.privacyNoticeLine).toBe(
      "Aviso de privacidade disponível na recepção da clínica.",
    );
    const prescription = await renderClinicalDocumentPdfBytes({
      documentType: "PRESCRIPTION",
      verificationCode: `${brandingB.verificationPrefix}-1A2B-3C4D-5E6F`,
      issuedAt: new Date("2026-12-10T13:00:00.000Z"),
      clinic: { ...brandingB, privacyNoticeLine: "Aviso de privacidade: https://x.test/p/beta." },
      patient,
      professional,
      payload: {
        body: "Tomar conforme orientação.",
        items: [{ medication: "Loratadina 10mg", frequency: "1x ao dia" }],
      },
    });
    expect(await extractPdfRawStreamText(prescription)).toContain("https://x.test/p/beta");
  });

  it("never fills a clinic's missing CNPJ with the CNPJ of clinic nº 1", async () => {
    for (const pdf of [
      await receipt(brandingWithoutCnpj),
      await consentTerm(brandingWithoutCnpj),
    ]) {
      expect(await extractPdfRawStreamText(pdf)).not.toContain(LEGACY_CNPJ);
    }
  });
});
