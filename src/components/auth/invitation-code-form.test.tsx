import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { InvitationCodeForm } from "./invitation-code-form";

const CODE = "ABCDE-FGHJK";
const acceptBodySchema = z.object({
  code: z.string(),
  currentPassword: z.string().optional(),
  newPassword: z.string().optional(),
});

/** Fake of POST /api/auth/invitations for an account that already works in another clinic. */
function stubInvitationsApi(): { readonly bodies: z.infer<typeof acceptBodySchema>[] } {
  const bodies: z.infer<typeof acceptBodySchema>[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input !== "/api/auth/invitations" || init?.method !== "POST") {
      return Response.json(
        { error: { code: "NOT_FOUND", message: "Não encontrado." } },
        { status: 404 },
      );
    }
    const body = acceptBodySchema.parse(JSON.parse(String(init.body)));
    bodies.push(body);
    if (body.code !== CODE) {
      return Response.json(
        {
          error: {
            code: "INVITATION_INVALID",
            message: "Código de convite inválido, expirado ou já utilizado.",
          },
        },
        { status: 422 },
      );
    }
    if (body.newPassword === undefined) {
      return Response.json(
        { error: { code: "NEW_PASSWORD_REQUIRED", message: "Defina uma nova senha." } },
        { status: 409 },
      );
    }
    return Response.json({
      data: { clinic: { id: "c", displayName: "Clínica Aurora" }, mfaSetupRequired: true },
    });
  });
  return { bodies };
}

describe("InvitationCodeForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses a wrong code and keeps the user on the form", async () => {
    stubInvitationsApi();
    const navigate = vi.fn();
    render(<InvitationCodeForm navigate={navigate} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Código do convite"), "ZZZZZ-ZZZZZ");
    await user.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Código de convite inválido");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("asks for a new password when the account joins another clinic, then sends it to the MFA enrollment", async () => {
    const api = stubInvitationsApi();
    const navigate = vi.fn();
    render(<InvitationCodeForm navigate={navigate} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Código do convite"), CODE);
    await user.click(screen.getByRole("button", { name: "Aceitar convite" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Defina uma nova senha.");

    await user.type(screen.getByLabelText("Senha atual"), "SenhaAntiga!2026");
    await user.type(screen.getByLabelText("Nova senha"), "SenhaNova!20261");
    await user.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(api.bodies.at(-1)).toEqual({
      code: CODE,
      currentPassword: "SenhaAntiga!2026",
      newPassword: "SenhaNova!20261",
    });
    expect(navigate).toHaveBeenCalledWith("/configurar-mfa");
  });
});
