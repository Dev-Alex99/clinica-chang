import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ChangePasswordDialog } from "./change-password-dialog";
import { ForcedPasswordChange } from "./forced-password-change";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const passwordBodySchema = z.object({ currentPassword: z.string(), newPassword: z.string() });
const ADMIN_NOTICE = /definida pela administração/;

/** Fake of POST /api/auth/password that accepts "SenhaAtual!2026" as the current password. */
function stubPasswordApi(): { readonly bodies: z.infer<typeof passwordBodySchema>[] } {
  const bodies: z.infer<typeof passwordBodySchema>[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input !== "/api/auth/password" || init?.method !== "POST") {
      return Response.json({ error: "Não encontrado." }, { status: 404 });
    }
    const body = passwordBodySchema.parse(JSON.parse(String(init.body)));
    bodies.push(body);
    return body.currentPassword === "SenhaAtual!2026"
      ? Response.json({ ok: true })
      : Response.json({ error: "Senha atual incorreta." }, { status: 422 });
  });
  return { bodies };
}

async function fillPasswords(current: string, next: string, confirmation = next): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Senha atual"), current);
  await user.type(screen.getByLabelText("Nova senha"), next);
  await user.type(screen.getByLabelText("Confirmar nova senha"), confirmation);
  await user.click(screen.getByRole("button", { name: "Salvar nova senha" }));
}

describe("ChangePasswordDialog", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is a dialog named by its title, with a named close button, and saves from its footer", async () => {
    const { bodies } = stubPasswordApi();
    const onClose = vi.fn();
    render(<ChangePasswordDialog onClose={onClose} />);

    expect(screen.getByRole("heading", { level: 2, name: "Alterar senha" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fechar", hidden: true })).toBeTruthy();

    await fillPasswords("SenhaAtual!2026", "NovaSenha!2026x");

    expect(bodies).toEqual([
      { currentPassword: "SenhaAtual!2026", newPassword: "NovaSenha!2026x" },
    ]);
    expect((await screen.findByRole("status")).textContent).toContain(
      "Senha alterada com sucesso.",
    );
  });

  it("refuses a confirmation that does not match before calling the server", async () => {
    const { bodies } = stubPasswordApi();
    render(<ChangePasswordDialog onClose={vi.fn()} />);

    await fillPasswords("SenhaAtual!2026", "NovaSenha!2026x", "OutraSenha!2026");

    expect(screen.getByRole("alert").textContent).toContain(
      "A confirmação não confere com a nova senha.",
    );
    expect(bodies).toEqual([]);
  });

  it("says nothing about the administration when the user opens it", () => {
    render(<ChangePasswordDialog onClose={vi.fn()} />);
    expect(document.body.textContent ?? "").not.toMatch(ADMIN_NOTICE);
  });
});

describe("ForcedPasswordChange (/trocar-senha)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    router.push.mockClear();
  });

  it("explains that the administration set the password only when the change is forced", () => {
    const { unmount } = render(
      <ForcedPasswordChange forced nextPath="/" platformName="CuraDesk" />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Defina uma nova senha" })).toBeTruthy();
    expect(document.body.textContent ?? "").toMatch(ADMIN_NOTICE);
    unmount();

    render(<ForcedPasswordChange forced={false} nextPath="/" platformName="CuraDesk" />);
    expect(screen.getByRole("heading", { level: 1, name: "Alterar senha" })).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(ADMIN_NOTICE);
  });

  it("goes on to the next step once the new password is saved", async () => {
    stubPasswordApi();
    render(<ForcedPasswordChange forced nextPath="/configurar-mfa" platformName="CuraDesk" />);

    await fillPasswords("SenhaAtual!2026", "NovaSenha!2026x");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Continuar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/configurar-mfa"));
  });
});
