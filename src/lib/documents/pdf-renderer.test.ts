import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenderClinicalDocumentPdfInput } from "./pdf-renderer";
import { renderClinicalDocumentPdfBytes } from "./pdf-renderer";
import { persistedDocumentPayloadSchema } from "./document-schemas";
import { buildPrescriptionItemLines } from "./prescription-pdf-layout";

const ISSUED_AT = new Date("2026-03-02T13:45:00.000Z");

const INPUT: RenderClinicalDocumentPdfInput = {
  documentType: "PRESCRIPTION",
  verificationCode: "CC-1A2B-3C4D-5E6F",
  issuedAt: ISSUED_AT,
  clinic: {
    name: "Clínica Chang",
    address: "Rua Roque Reinaldo, nº 11 - Pau Brasil - BA",
    city: "Pau Brasil/BA",
    cnpj: "51.534.778/0001-11",
  },
  patient: {
    fullName: "Maria Fernanda Souza",
    socialName: null,
    cpf: "52998224725",
    birthDate: "1990-05-14",
    addressStreet: "Rua das Flores",
    addressNumber: "10",
    addressCity: "Pau Brasil",
    addressUf: "BA",
  },
  professional: {
    fullName: "Dra. Helena Chang",
    signatureTitlePt: "Médica",
    councilType: "CRM",
    councilNumber: "12345",
    councilUf: "BA",
    rqeNumber: null,
  },
  payload: {
    body: "Tomar conforme orientação.",
    items: [{ medication: "Loratadina 10mg", frequency: "1x ao dia" }],
  },
};

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("renderClinicalDocumentPdfBytes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the same bytes for the same input, whatever the clock says", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-02T13:45:01.000Z"));
    const first = await renderClinicalDocumentPdfBytes(INPUT);
    vi.setSystemTime(new Date("2027-11-20T08:00:00.000Z"));
    const second = await renderClinicalDocumentPdfBytes(INPUT);

    expect(sha256Hex(second)).toBe(sha256Hex(first));
  });

  it("renders a structured route and duration (spec 03, D9) deterministically", async () => {
    const structured: RenderClinicalDocumentPdfInput = {
      ...INPUT,
      payload: {
        body: "",
        items: [
          {
            medication: "Loratadina 10mg",
            route: "ORAL",
            frequency: "1x ao dia",
            duration: { kind: "DAYS", days: 7 },
          },
          { medication: "Losartana 50mg", route: "ORAL", duration: { kind: "CONTINUOUS" } },
        ],
      },
    };

    const first = await renderClinicalDocumentPdfBytes(structured);
    const second = await renderClinicalDocumentPdfBytes(structured);

    expect(sha256Hex(second)).toBe(sha256Hex(first));
    expect(sha256Hex(first)).not.toBe(sha256Hex(await renderClinicalDocumentPdfBytes(INPUT)));
  });

  it("prints an earlier prescription's free-text route and duration exactly as before", () => {
    // A payload stored before D9: route and duration were plain strings.
    const stored = persistedDocumentPayloadSchema.parse({
      schemaVersion: 1,
      items: [
        {
          medication: "Amoxicilina 500 mg",
          route: "Oral",
          frequency: "8/8h",
          duration: "7 dias",
          instructions: "Após refeições",
        },
      ],
    });

    expect(buildPrescriptionItemLines(stored.items ?? [], null)).toEqual([
      "1. Amoxicilina 500 mg\n    Via: Oral  •  Posologia: 8/8h  •  Duração: 7 dias  •  Orientações: Após refeições",
    ]);
  });

  it("prints the structured posology with its pt-BR labels", () => {
    expect(
      buildPrescriptionItemLines(
        [
          { medication: "A", route: "ORAL", duration: { kind: "DAYS", days: 7 } },
          { medication: "B", route: "INHALED", duration: { kind: "CONTINUOUS" } },
          { medication: "C", duration: { kind: "AS_NEEDED" } },
        ],
        null,
      ),
    ).toEqual([
      "1. A\n    Via oral  •  Duração: 7 dias",
      "2. B\n    Via inalatória  •  Uso contínuo",
      "3. C\n    Se necessário",
    ]);
  });

  it("stamps both creation and modification dates with issuedAt", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-11-20T08:00:00.000Z"));
    const parsed = await PDFDocument.load(await renderClinicalDocumentPdfBytes(INPUT), {
      updateMetadata: false,
    });

    expect(parsed.getCreationDate()?.toISOString()).toBe(ISSUED_AT.toISOString());
    expect(parsed.getModificationDate()?.toISOString()).toBe(ISSUED_AT.toISOString());
  });
});
