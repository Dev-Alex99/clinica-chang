import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
    isSuperseded: false,
    ...overrides,
  };
}

function blockedConsent(): ConsentTermDto {
  return signedConsent({
    status: "BLOCKED",
    signerName: null,
    signerRole: null,
    signerIdentityVerified: null,
    signedAt: null,
  });
}

function renderItem(
  consent: ConsentTermDto,
  props: { onReissue?: (consentId: string) => void; isReissuing?: boolean } = {},
): void {
  render(
    <ul>
      <ConsentTermListItem
        consent={consent}
        onReissue={props.onReissue ?? (() => undefined)}
        isReissuing={props.isReissuing ?? false}
      />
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

  it("shows a term blocked by failed identity checks as blocked, not pending", () => {
    renderItem(blockedConsent());

    screen.getByText("Bloqueado (identidade não confirmada)");
    expect(screen.queryByText("Pendente")).toBeNull();
    expect(screen.queryByText("PDF assinado")).toBeNull();
  });

  it("offers a new link for a blocked term and hands its id to onReissue", async () => {
    const onReissue = vi.fn<(consentId: string) => void>();
    renderItem(blockedConsent(), { onReissue });

    await userEvent.click(screen.getByRole("button", { name: "Gerar novo link" }));

    expect(onReissue).toHaveBeenCalledWith("0193a1b2-0000-7000-8000-0000000000c1");
  });

  it("disables the new-link button while the reissue is in flight", () => {
    renderItem(blockedConsent(), { isReissuing: true });

    const button = screen.getByRole("button", { name: "Gerar novo link" });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("offers no new link for a blocked term that a newer term already replaces", () => {
    renderItem({ ...blockedConsent(), isSuperseded: true });

    screen.getByText("Novo link gerado");
    expect(screen.queryByRole("button", { name: "Gerar novo link" })).toBeNull();
  });

  it("offers no new link for terms that are not blocked", () => {
    renderItem(signedConsent({}));
    renderItem(signedConsent({ status: "PENDING", signedAt: null, signerName: null }));

    expect(screen.queryByRole("button", { name: "Gerar novo link" })).toBeNull();
  });
});
