import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { ConsentSignClient } from "./consent-sign-client";

const TOKEN = "tok_signer_identity";
const CONSENT_URL = `/api/public/termo/${TOKEN}`;
const SIGN_URL = `${CONSENT_URL}/sign`;
const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgo=";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function publicConsent() {
  return {
    data: {
      id: "0193a1b2-0000-7000-8000-0000000000a1",
      clinicName: "Clínica Chang",
      title: "Termo de Consentimento para Teste Cutâneo (Prick Test)",
      bodyText: "Declaro que fui informado(a) sobre o procedimento.",
      patientDisplayName: "Lia Santos",
      professionalName: "Dra. Renata Chang",
      councilLabel: "CRM-BA 12345",
      expiresAt: "2026-12-11T12:00:00.000Z",
    },
  };
}

/** Answers the consent GET with a pending term and the sign POST with `signResponse`. */
function fakeConsentApi(signResponse: () => Response): ReturnType<typeof vi.fn<typeof fetch>> {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === CONSENT_URL) {
      return jsonResponse(publicConsent());
    }
    if (url === SIGN_URL) {
      return signResponse();
    }
    return jsonResponse({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/*
 * jsdom has no 2D canvas and no layout. The signature pad only needs a context whose drawing
 * calls are accepted, a non-empty box to map pointer coordinates, and a PNG export.
 */
const canvasPrototypeKeys = ["getContext", "getBoundingClientRect", "toDataURL"] as const;
const originalCanvasDescriptors = new Map<string, PropertyDescriptor | undefined>();

function stubSignatureCanvas(): void {
  const noop = (): void => undefined;
  const fakeContext = {
    setTransform: noop,
    fillRect: noop,
    beginPath: noop,
    arc: noop,
    fill: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    stroke: noop,
  };
  const box = { x: 0, y: 0, top: 0, left: 0, right: 600, bottom: 220, width: 600, height: 220 };
  for (const key of canvasPrototypeKeys) {
    originalCanvasDescriptors.set(
      key,
      Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key),
    );
  }
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => fakeContext,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ ...box, toJSON: () => box }),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "toDataURL", {
    configurable: true,
    value: () => PNG_DATA_URL,
  });
}

function restoreSignatureCanvas(): void {
  for (const key of canvasPrototypeKeys) {
    const descriptor = originalCanvasDescriptors.get(key);
    if (descriptor === undefined) {
      Reflect.deleteProperty(HTMLCanvasElement.prototype, key);
    } else {
      Object.defineProperty(HTMLCanvasElement.prototype, key, descriptor);
    }
  }
}

async function fillAndSign(role: string, cpf: string): Promise<void> {
  fireEvent.click(await screen.findByRole("radio", { name: role }));
  fireEvent.change(screen.getByLabelText("Nome completo do assinante"), {
    target: { value: "Ana Souza Santos" },
  });
  fireEvent.change(screen.getByLabelText(/CPF de quem está assinando/), {
    target: { value: cpf },
  });
  const pad = screen.getByLabelText("Área para desenhar sua assinatura");
  fireEvent.pointerDown(pad, { pointerId: 1, pointerType: "touch", clientX: 40, clientY: 60 });
  fireEvent.pointerUp(pad, { pointerId: 1, pointerType: "touch", clientX: 90, clientY: 80 });
  fireEvent.click(screen.getByLabelText(/Li e concordo integralmente/));
  fireEvent.click(screen.getByRole("button", { name: "Assinar termo" }));
}

describe("ConsentSignClient", () => {
  beforeEach(() => {
    stubSignatureCanvas();
  });

  afterEach(() => {
    restoreSignatureCanvas();
  });

  it("asks who is signing before the term can be signed", async () => {
    fakeConsentApi(() => jsonResponse({}, 500));

    render(
      <ConsentSignClient
        token={TOKEN}
        clinicName="Clínica Aurora"
        privacyNoticeHref="/privacidade/clinica-aurora"
        platformName="CuraDesk"
      />,
    );

    const group = await screen.findByRole("group", { name: "Quem está assinando?" });
    expect(group).toBeDefined();
    screen.getByRole("radio", { name: "Sou o(a) paciente" });
    screen.getByRole("radio", { name: "Sou o(a) responsável legal" });

    const pad = screen.getByLabelText("Área para desenhar sua assinatura");
    fireEvent.pointerDown(pad, { pointerId: 1, pointerType: "touch", clientX: 40, clientY: 60 });
    fireEvent.pointerUp(pad, { pointerId: 1, pointerType: "touch", clientX: 90, clientY: 80 });
    fireEvent.click(screen.getByLabelText(/Li e concordo integralmente/));

    const submit = screen.getByRole("button", { name: "Assinar termo" });
    expect(submit).toHaveProperty("disabled", true);
    fireEvent.submit(submit.closest("form") ?? submit);
    await screen.findByText("Informe quem está assinando o termo.");
  });

  it("sends the declared role and shows the server's pt-BR identity error", async () => {
    const mismatch = "O CPF informado não confere com o cadastro da clínica. Restam 4 tentativas.";
    const fetchMock = fakeConsentApi(() =>
      jsonResponse({ error: { code: "CONSENT_SIGNER_CPF_MISMATCH", message: mismatch } }, 422),
    );

    render(
      <ConsentSignClient
        token={TOKEN}
        clinicName="Clínica Aurora"
        privacyNoticeHref="/privacidade/clinica-aurora"
        platformName="CuraDesk"
      />,
    );
    await fillAndSign("Sou o(a) responsável legal", "52998224725");

    expect((await screen.findByRole("alert")).textContent).toContain(mismatch);

    const signCall = fetchMock.mock.calls.find(([input]) => String(input) === SIGN_URL);
    const body: unknown = JSON.parse(String(signCall?.[1]?.body));
    expect(body).toMatchObject({ signerRole: "LEGAL_GUARDIAN", signerCpf: "529.982.247-25" });
  });

  it("shows the blocked-term page when the attempts are exhausted", async () => {
    const blocked =
      "Este termo foi bloqueado por tentativas inválidas. Solicite um novo link à clínica.";
    fakeConsentApi(() =>
      jsonResponse({ error: { code: "CONSENT_TERM_BLOCKED", message: blocked } }, 410),
    );

    render(
      <ConsentSignClient
        token={TOKEN}
        clinicName="Clínica Aurora"
        privacyNoticeHref="/privacidade/clinica-aurora"
        platformName="CuraDesk"
      />,
    );
    await fillAndSign("Sou o(a) paciente", "52998224725");

    await screen.findByRole("heading", { name: "Termo bloqueado" });
    await waitFor(() => {
      screen.getByText(blocked);
    });
    // With no term to show, the page names the clinic the link was issued by.
    screen.getByText("Clínica Aurora");
  });

  it("flags an invalid CPF only once the signer leaves the field", async () => {
    fakeConsentApi(() => jsonResponse({}, 500));

    const { container } = render(
      <ConsentSignClient
        token={TOKEN}
        clinicName="Clínica Aurora"
        privacyNoticeHref="/privacidade/clinica-aurora"
        platformName="CuraDesk"
      />,
    );
    const cpf = await screen.findByLabelText("CPF de quem está assinando");
    await expectNoSeriousAxeViolations(container);

    fireEvent.change(cpf, { target: { value: "11111111111" } });
    expect(cpf.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("CPF inválido. Confira os 11 dígitos.")).toBeNull();

    fireEvent.blur(cpf);
    expect(cpf.getAttribute("aria-invalid")).toBe("true");
    screen.getByText("CPF inválido. Confira os 11 dígitos.");
  });

  it("explains an unknown link under the platform brand", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse(
          {
            error: {
              code: "CONSENT_TERM_NOT_FOUND",
              message: "Termo de consentimento não encontrado.",
            },
          },
          404,
        ),
      ),
    );

    const { container } = render(
      <ConsentSignClient
        token={TOKEN}
        clinicName={null}
        privacyNoticeHref={null}
        platformName="CuraDesk"
      />,
    );

    await screen.findByRole("heading", { level: 1, name: "Link não encontrado" });
    screen.getByRole("img", { name: "CuraDesk" });
    await expectNoSeriousAxeViolations(container);
  });
});
