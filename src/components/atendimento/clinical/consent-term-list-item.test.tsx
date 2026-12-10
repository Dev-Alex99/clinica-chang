import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ConsentTermDto } from "./api-schemas";
import { ConsentTermListItem } from "./consent-term-list-item";

function signedConsent(overrides: Partial<ConsentTermDto>): ConsentTermDto {
  return {
    id: "0193a1b2-0000-7000-8000-0000000000c1",
    patientId: "0193a1b2-0000-7000-8000-000000000002",
    encounterId: null,
    templateKey: "ALERGOLOGIA_PRICK_TEST",
    title: "Termo de Consentimento para Teste Cutâneo",
    status: "SIGNED",
    signerName: "Ana Souza Santos",
    signerRole: "LEGAL_GUARDIAN",
    signerIdentityVerified: true,
    expiresAt: "2026-12-11T12:00:00.000Z",
    signedAt: "2026-12-10T12:30:00.000Z",
    createdAt: "2026-12-10T12:00:00.000Z",
    ...overrides,
  };
}

function renderItem(consent: ConsentTermDto): void {
  render(
    <ul>
      <ConsentTermListItem consent={consent} />
    </ul>,
  );
}

describe("ConsentTermListItem", () => {
  it("names the signer and their role", () => {
    renderItem(signedConsent({}));

    screen.getByText("Assinado por Ana Souza Santos (Responsável legal)");
    expect(screen.queryByText("Identidade não verificada por CPF")).toBeNull();
  });

  it("flags a signature whose identity was not verified by CPF", () => {
    renderItem(signedConsent({ signerRole: "PATIENT", signerIdentityVerified: false }));

    screen.getByText("Identidade não verificada por CPF");
  });
});
