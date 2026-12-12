import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { createDraftStore } from "./draft-store";
import { emptyDraft } from "./soap-draft";
import { SpecialtySection } from "./specialty-section";

const ADULT_BIRTH_DATE = "1980-05-05";
const CALCULATOR = /calculadora de dose pediátrica/i;

function yearsAgo(years: number): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function renderSection(specialty: MedicalFormKey, birthDate: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
  render(
    <SpecialtySection
      store={createDraftStore(emptyDraft(specialty))}
      patientId="0193a1b2-0000-7000-8000-000000000002"
      patientBirthDate={birthDate}
      patientSex="MALE"
      encounterId="0193a1b2-0000-7000-8000-000000000001"
      clinicalRecordId={null}
      disabled={false}
    />,
  );
}

describe("Seção clínica da especialidade", () => {
  it("does not offer the pediatric dose calculator for an adult in Clínica Geral", () => {
    renderSection("CLINICA_GERAL", ADULT_BIRTH_DATE);
    expect(screen.queryByText(CALCULATOR)).toBeNull();
  });

  it("offers the pediatric dose calculator for a 17-year-old in Clínica Geral", () => {
    renderSection("CLINICA_GERAL", yearsAgo(17));
    expect(screen.getByText(CALCULATOR)).toBeDefined();
  });

  it("offers the pediatric dose calculator in Pediatria", () => {
    renderSection("PEDIATRIA", yearsAgo(4));
    expect(screen.getByText(CALCULATOR)).toBeDefined();
  });

  it("names the form as a status, not as a button", () => {
    renderSection("CLINICA_GERAL", ADULT_BIRTH_DATE);
    expect(screen.getByText("Formulário: Clínica Geral")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Formulário/ })).toBeNull();
  });
});
