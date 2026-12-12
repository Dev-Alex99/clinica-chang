import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MfaSettingsDialog } from "./mfa-settings-dialog";

/** Fake of GET /api/auth/mfa (and the remembered devices list) that answers once `release` runs. */
function stubMfaApi(enabled: boolean): { readonly release: () => void } {
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal("fetch", async (input: string) => {
    await ready;
    if (input === "/api/auth/mfa") {
      return Response.json({
        status: { enabled, required: true, recoveryCodesRemaining: 7 },
      });
    }
    return Response.json({ devices: [] });
  });
  return { release: () => release() };
}

describe("MfaSettingsDialog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a skeleton while loading, then the active status, in a dialog with a named ×", async () => {
    const api = stubMfaApi(true);
    render(<MfaSettingsDialog onClose={vi.fn()} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Verificação em duas etapas" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Fechar", hidden: true }).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByRole("status", { hidden: true }).getAttribute("aria-busy")).toBe("true");
    expect(document.body.textContent ?? "").not.toContain("Carregando...");

    api.release();

    expect(await screen.findByText(/Códigos de recuperação disponíveis/)).toBeTruthy();
    expect(document.body.textContent ?? "").toContain("7");
  });
});
