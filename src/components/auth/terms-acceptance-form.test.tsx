import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildPlatformTerms,
  CURRENT_PLATFORM_TERMS_VERSION,
  PLATFORM_TERMS_ACCEPTANCE_LABEL,
} from "@/lib/privacy/platform-terms-content";
import { TermsAcceptanceForm } from "./terms-acceptance-form";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const sentBodySchema = z.object({
  version: z.string(),
  accepted: z.boolean(),
  nextPath: z.string().optional(),
});

const TERMS = buildPlatformTerms("CuraDesk", "privacidade@curadesk.com.br");

function stubAcceptance(status: number, body: unknown): { readonly bodies: unknown[] } {
  const bodies: unknown[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input === "/api/auth/terms-acceptance" && init?.method === "POST") {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json(body, { status });
    }
    if (input === "/api/auth/logout" && init?.method === "POST") {
      return Response.json({ ok: true }, { status: 200 });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  });
  return { bodies };
}

describe("TermsAcceptanceForm", () => {
  beforeEach(() => {
    router.push.mockClear();
    router.refresh.mockClear();
  });

  it("renders the pt-BR Terms, version badge, draft notice, mandatory checkbox and logout option", () => {
    render(<TermsAcceptanceForm platformName="CuraDesk" terms={TERMS} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Termos de Uso da Plataforma CuraDesk" }),
    ).not.toBeNull();
    expect(screen.getByText(`${TERMS.versionLabel} · ${TERMS.updatedAtLabel}`)).not.toBeNull();
    expect(screen.getByText(TERMS.draftNotice)).not.toBeNull();
    expect(
      screen.getByRole("region", { name: "Texto dos Termos de Uso da Plataforma" }),
    ).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: PLATFORM_TERMS_ACCEPTANCE_LABEL })).toHaveProperty(
      "checked",
      false,
    );
    expect(screen.getByRole("button", { name: "Aceitar e continuar" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Sair da conta" })).not.toBeNull();
  });

  it("refuses submission when the checkbox is unchecked without calling the API", async () => {
    const user = userEvent.setup();
    const { bodies } = stubAcceptance(200, {
      accepted: true,
      termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
      mustChangePassword: false,
      needsClinicSelection: false,
      mfaSetupRequired: false,
      nextPath: "/recepcao",
    });
    render(<TermsAcceptanceForm platformName="CuraDesk" terms={TERMS} />);

    await user.click(screen.getByRole("button", { name: "Aceitar e continuar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Marque a opção de concordância");
    expect(bodies).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("submits acceptance with the current version and navigates to the server-returned destination", async () => {
    const user = userEvent.setup();
    const { bodies } = stubAcceptance(200, {
      accepted: true,
      termsVersion: CURRENT_PLATFORM_TERMS_VERSION,
      mustChangePassword: false,
      needsClinicSelection: false,
      mfaSetupRequired: true,
      nextPath: "/configurar-mfa",
    });
    render(
      <TermsAcceptanceForm
        platformName="CuraDesk"
        terms={TERMS}
        nextPath="/recepcao/agenda/semana"
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: PLATFORM_TERMS_ACCEPTANCE_LABEL }));
    await user.click(screen.getByRole("button", { name: "Aceitar e continuar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/configurar-mfa"));
    expect(sentBodySchema.parse(bodies[0])).toEqual({
      version: CURRENT_PLATFORM_TERMS_VERSION,
      accepted: true,
      nextPath: "/recepcao/agenda/semana",
    });
  });

  it("redirects to /trocar-senha when the server requires a password change first", async () => {
    const user = userEvent.setup();
    stubAcceptance(403, {
      error: {
        code: "PASSWORD_CHANGE_REQUIRED",
        message: "Defina uma nova senha antes de aceitar os Termos de Uso.",
      },
    });
    render(<TermsAcceptanceForm platformName="CuraDesk" terms={TERMS} />);

    await user.click(screen.getByRole("checkbox", { name: PLATFORM_TERMS_ACCEPTANCE_LABEL }));
    await user.click(screen.getByRole("button", { name: "Aceitar e continuar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/trocar-senha"));
  });

  it("shows the pt-BR error returned by the server when validation fails", async () => {
    const user = userEvent.setup();
    stubAcceptance(422, {
      error: {
        code: "VALIDATION_ERROR",
        message: "A versão dos Termos de Uso está desatualizada.",
      },
    });
    render(<TermsAcceptanceForm platformName="CuraDesk" terms={TERMS} />);

    await user.click(screen.getByRole("checkbox", { name: PLATFORM_TERMS_ACCEPTANCE_LABEL }));
    await user.click(screen.getByRole("button", { name: "Aceitar e continuar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("desatualizada");
    expect(router.push).not.toHaveBeenCalled();
  });
});
