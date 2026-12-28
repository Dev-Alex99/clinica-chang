import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  getSessionEpoch,
  getSessionExpiredSnapshot,
  reportSessionExpired,
} from "@/lib/client/session-store";
import { LoginForm } from "./login-form";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const loginBodySchema = z.object({ email: z.string(), password: z.string() }).passthrough();

const SIGNED_IN = {
  actor: { userId: "0193a1b2-0000-7000-8000-000000000001", roles: ["DOCTOR"] },
  mustChangePassword: false,
  termsAcceptanceRequired: false,
  mfaSetupRequired: false,
  clinicSelectionRequired: false,
};

/** Fake of POST /api/auth/login that answers with `status`/`body` and records the bodies sent. */
function stubLogin(status: number, body: unknown): { readonly bodies: unknown[] } {
  const bodies: unknown[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input !== "/api/auth/login" || init?.method !== "POST") {
      return Response.json({ error: "not found" }, { status: 404 });
    }
    bodies.push(JSON.parse(String(init.body)));
    return Response.json(body, { status });
  });
  return { bodies };
}

function emailField(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>("E-mail");
}

function passwordField(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>("Senha", { selector: "input" });
}

/** The text of the elements `aria-describedby` points at. */
function describedText(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => (id === "" ? "" : (document.getElementById(id)?.textContent ?? "")))
    .join(" ");
}

describe("LoginForm", () => {
  beforeEach(() => {
    router.push.mockClear();
  });

  it("asks for the e-mail with a generic placeholder, under the CuraDesk brand", () => {
    render(<LoginForm platformName="CuraDesk" />);

    expect(screen.getByRole("img", { name: "CuraDesk" })).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Entrar" })).not.toBeNull();
    const email = emailField();
    expect(email.type).toBe("email");
    expect(email.autocomplete).toBe("username");
    expect(email.placeholder).toBe("seu.email@clinica.com.br");
    expect(passwordField().type).toBe("password");
    expect(document.body.textContent ?? "").not.toMatch(/chang|usuário/i);
    expect(screen.getByRole("link", { name: "Avisos de Privacidade" }).getAttribute("href")).toBe(
      "/privacidade",
    );
  });

  it("shows and hides the password", async () => {
    const user = userEvent.setup();
    render(<LoginForm platformName="CuraDesk" />);

    const toggle = screen.getByRole("button", { name: "Mostrar senha" });
    await user.click(toggle);
    expect(passwordField().type).toBe("text");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(passwordField().type).toBe("password");
  });

  it("ties a missing e-mail to its field and focuses it, without calling the server", async () => {
    const user = userEvent.setup();
    const { bodies } = stubLogin(200, SIGNED_IN);
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    const email = emailField();
    expect(email.getAttribute("aria-invalid")).toBe("true");
    expect(describedText(email)).toContain("Informe seu e-mail.");
    expect(document.activeElement).toBe(email);
    expect(passwordField().getAttribute("aria-invalid")).toBeNull();
    expect(bodies).toEqual([]);
  });

  it("ties a missing password to its field", async () => {
    const user = userEvent.setup();
    stubLogin(200, SIGNED_IN);
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    const password = passwordField();
    expect(password.getAttribute("aria-invalid")).toBe("true");
    expect(describedText(password)).toContain("Informe sua senha.");
    expect(document.activeElement).toBe(password);
  });

  it("signs in with the e-mail and goes to the professional's home", async () => {
    const user = userEvent.setup();
    const { bodies } = stubLogin(200, SIGNED_IN);
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "  Pessoa@Clinica.com.br ");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/atendimento"));
    const sent = loginBodySchema.parse(bodies[0]);
    expect(sent.email).toBe("Pessoa@Clinica.com.br");
    expect(sent.password).toBe("segredo-forte");
  });

  it.each([
    [["ADMIN", "DOCTOR"], "/atendimento"],
    [["SECRETARY"], "/recepcao"],
    [["ADMIN"], "/admin"],
  ] as const)("lands %j on %s (spec 05, D3)", async (roles, home) => {
    const user = userEvent.setup();
    stubLogin(200, { ...SIGNED_IN, actor: { ...SIGNED_IN.actor, roles } });
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(home));
  });

  it("returns to the page that asked for the login (F17)", async () => {
    const user = userEvent.setup();
    stubLogin(200, SIGNED_IN);
    render(
      <LoginForm platformName="CuraDesk" nextPath="/recepcao/agenda/semana?data=2026-12-14" />,
    );

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/recepcao/agenda/semana?data=2026-12-14"),
    );
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example"])(
    "ignores the outside address %s and goes home",
    async (nextPath) => {
      const user = userEvent.setup();
      stubLogin(200, SIGNED_IN);
      render(<LoginForm platformName="CuraDesk" nextPath={nextPath} />);

      await user.type(emailField(), "pessoa@clinica.com.br");
      await user.type(passwordField(), "segredo-forte");
      await user.click(screen.getByRole("button", { name: "Entrar" }));

      await waitFor(() => expect(router.push).toHaveBeenCalledWith("/atendimento"));
    },
  );

  it("changes the password first, even with a page to return to", async () => {
    const user = userEvent.setup();
    stubLogin(200, { ...SIGNED_IN, mustChangePassword: true, termsAcceptanceRequired: true });
    render(<LoginForm platformName="CuraDesk" nextPath="/recepcao/agenda/semana" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/trocar-senha"));
  });

  it("routes to /aceitar-termos before clinic selection and MFA, preserving safe next=", async () => {
    const user = userEvent.setup();
    stubLogin(200, {
      ...SIGNED_IN,
      termsAcceptanceRequired: true,
      clinicSelectionRequired: true,
      mfaSetupRequired: true,
    });
    render(<LoginForm platformName="CuraDesk" nextPath="/recepcao/agenda/semana" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        "/aceitar-termos?next=%2Frecepcao%2Fagenda%2Fsemana",
      ),
    );
  });

  it("starts a new session period, so a 401 from before the logout opens no re-login dialog", async () => {
    const user = userEvent.setup();
    stubLogin(200, SIGNED_IN);
    // A request still in flight when the previous session logged out came back 401.
    reportSessionExpired(getSessionEpoch());
    expect(getSessionExpiredSnapshot()).toBe(true);
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/atendimento"));
    expect(getSessionExpiredSnapshot()).toBe(false);
  });

  it("announces wrong credentials and marks both fields", async () => {
    const user = userEvent.setup();
    stubLogin(401, { error: "Credenciais inválidas." });
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "errada");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("E-mail ou senha incorretos. Tente novamente.");
    expect(emailField().getAttribute("aria-invalid")).toBe("true");
    expect(passwordField().getAttribute("aria-invalid")).toBe("true");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("asks for the second factor when the account has one", async () => {
    const user = userEvent.setup();
    stubLogin(200, { step: "MFA" });
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByRole("button", { name: "Verificar e entrar" })).not.toBeNull();
  });

  it("offers to remember the browser for 30 days, unchecked, and sends the choice with the code", async () => {
    const user = userEvent.setup();
    const { bodies } = stubLogin(200, { step: "MFA" });
    render(<LoginForm platformName="CuraDesk" />);

    await user.type(emailField(), "pessoa@clinica.com.br");
    await user.type(passwordField(), "segredo-forte");
    await user.click(screen.getByRole("button", { name: "Entrar" }));
    const remember = await screen.findByRole("checkbox", {
      name: "Lembrar este dispositivo por 30 dias",
    });
    expect(remember).toHaveProperty("checked", false);

    await user.click(remember);
    await user.type(screen.getByLabelText(/Código de verificação/), "123456");
    await user.click(screen.getByRole("button", { name: "Verificar e entrar" }));

    await waitFor(() => {
      expect(bodies).toHaveLength(2);
    });
    expect(bodies[0]).not.toHaveProperty("rememberDevice");
    expect(bodies[1]).toMatchObject({ totpCode: "123456", rememberDevice: true });
  });

  describe("second-factor step (08/05, D15)", () => {
    /** Signs in up to the code step; the server then answers the code with `codeAnswer`. */
    async function reachCodeStep(codeAnswer: {
      readonly status: number;
      readonly body: unknown;
    }): Promise<{ readonly user: ReturnType<typeof userEvent.setup>; readonly sent: unknown[] }> {
      const user = userEvent.setup();
      const sent: unknown[] = [];
      vi.stubGlobal("fetch", async (_input: string, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return sent.length === 1
          ? Response.json({ step: "MFA" }, { status: 200 })
          : Response.json(codeAnswer.body, { status: codeAnswer.status });
      });
      render(<LoginForm platformName="CuraDesk" />);
      await user.type(emailField(), "pessoa@clinica.com.br");
      await user.type(passwordField(), "segredo-forte");
      await user.click(screen.getByRole("button", { name: "Entrar" }));
      await screen.findByRole("button", { name: "Verificar e entrar" });
      return { user, sent };
    }

    function codeField(): HTMLInputElement {
      return screen.getByLabelText<HTMLInputElement>(/Código de (verificação|recuperação)/);
    }

    it("keeps a wrong code in its field, focused and selected for retyping", async () => {
      const { user } = await reachCodeStep({
        status: 401,
        body: { error: "Código de verificação inválido.", code: "MFA_INVALID" },
      });

      await user.type(codeField(), "654321");
      await user.click(screen.getByRole("button", { name: "Verificar e entrar" }));

      expect((await screen.findByRole("alert")).textContent).toContain(
        "Código de verificação inválido.",
      );
      const field = codeField();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.value).toBe("654321");
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, 6]);
    });

    it("focuses the empty code field instead of calling the server", async () => {
      const { user, sent } = await reachCodeStep({ status: 200, body: SIGNED_IN });

      await user.click(screen.getByRole("button", { name: "Verificar e entrar" }));

      expect(document.activeElement).toBe(codeField());
      expect(sent).toHaveLength(1);
    });

    it("takes only digits for the authenticator code", async () => {
      const { user } = await reachCodeStep({ status: 200, body: SIGNED_IN });

      await user.type(codeField(), "12a");
      expect(codeField().value).toBe("12");
    });

    it("takes letters, digits and dashes for a recovery code", async () => {
      const { user } = await reachCodeStep({ status: 200, body: SIGNED_IN });

      await user.click(screen.getByRole("button", { name: "Usar um código de recuperação" }));
      await user.type(codeField(), "7k2m-Q!x 4");
      expect(codeField().value).toBe("7k2m-Qx4");
    });
  });

  it("tells a browser without JavaScript to turn it on", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<LoginForm platformName="CuraDesk" />);

    expect(container.querySelector("noscript")?.innerHTML).toContain(
      "Ative o JavaScript para entrar.",
    );
  });
});
