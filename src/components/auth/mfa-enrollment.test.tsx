import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MfaEnrollment } from "./mfa-enrollment";

const VALID_CODE = "246810";
const RECOVERY_CODES = Array.from({ length: 10 }, (_, index) => `AB${index}C-DEFG-HJKM-NPQR`);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** In-memory stand-in for `/api/auth/mfa/setup` and `/api/auth/mfa/enable`. */
function fakeMfaApi() {
  const enableBodies: unknown[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === "/api/auth/mfa/setup" && init?.method === "POST") {
      return jsonResponse({
        enrollment: {
          secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
          otpauthUri:
            "otpauth://totp/Cl%C3%ADnica%20Chang:ana?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
          qrCodeDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      });
    }
    if (
      url === "/api/auth/mfa/enable" &&
      init?.method === "POST" &&
      typeof init.body === "string"
    ) {
      const body = z.object({ code: z.string() }).parse(JSON.parse(init.body));
      enableBodies.push(body);
      return body.code === VALID_CODE
        ? jsonResponse({ recoveryCodes: RECOVERY_CODES })
        : jsonResponse({ error: "Código de verificação inválido.", code: "MFA_CODE_INVALID" }, 422);
    }
    return jsonResponse({ error: "Not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { enableBodies };
}

describe("MfaEnrollment", () => {
  it("walks from the QR code to the recovery codes, retrying after a wrong code", async () => {
    const api = fakeMfaApi();
    const onFinished = vi.fn();
    const user = userEvent.setup();
    render(<MfaEnrollment finishLabel="Continuar para o sistema" onFinished={onFinished} />);

    await user.click(screen.getByRole("button", { name: "Configurar aplicativo autenticador" }));
    expect(
      await screen.findByRole("img", {
        name: "QR code para adicionar a conta ao aplicativo autenticador",
      }),
    ).toBeDefined();
    expect(screen.getByLabelText("Chave de configuração").textContent).toBe(
      "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP",
    );

    const codeInput = screen.getByRole("textbox", { name: /Código de 6 dígitos/ });
    await user.type(codeInput, "111111");
    await user.click(screen.getByRole("button", { name: "Ativar verificação em duas etapas" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Código de verificação inválido.");

    await user.type(screen.getByRole("textbox", { name: /Código de 6 dígitos/ }), VALID_CODE);
    await user.click(screen.getByRole("button", { name: "Ativar verificação em duas etapas" }));

    const list = await screen.findByRole("list", { name: "Códigos de recuperação" });
    expect(list.textContent).toContain(RECOVERY_CODES[0]);
    expect(api.enableBodies).toEqual([{ code: "111111" }, { code: VALID_CODE }]);

    const finish = screen.getByRole("button", { name: "Continuar para o sistema" });
    await user.click(finish);
    expect(onFinished).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("checkbox", {
        name: "Guardei meus códigos de recuperação em local seguro.",
      }),
    );
    await user.click(finish);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("asks for six digits before calling the server", async () => {
    const api = fakeMfaApi();
    const user = userEvent.setup();
    render(<MfaEnrollment finishLabel="Concluir" onFinished={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Configurar aplicativo autenticador" }));
    await user.type(await screen.findByRole("textbox", { name: /Código de 6 dígitos/ }), "12a");
    await user.click(screen.getByRole("button", { name: "Ativar verificação em duas etapas" }));

    expect(screen.getByRole("alert").textContent).toBe(
      "Digite o código de 6 dígitos exibido no aplicativo.",
    );
    expect(api.enableBodies).toEqual([]);
  });
});
