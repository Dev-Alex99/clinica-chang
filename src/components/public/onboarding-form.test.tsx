import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { OnboardingForm } from "./onboarding-form";

const TOKEN = "tok_onboarding";
const LINK_URL = `/api/public/cadastro/${TOKEN}`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const validLink = () =>
  jsonResponse({
    data: {
      valid: true,
      clinicName: "Clínica Aurora",
      expectedName: null,
      expiresAt: "2026-12-20T12:00:00.000Z",
    },
  });

function fakeOnboardingApi(submit: () => Response) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === LINK_URL && init?.method === "POST") return submit();
    if (url === LINK_URL) return validLink();
    return jsonResponse({ error: { code: "NOT_FOUND", message: "CEP não encontrado." } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderForm(clinicName: string | null = "Clínica Aurora") {
  return render(
    <OnboardingForm
      token={TOKEN}
      clinicName={clinicName}
      privacyNoticeHref={clinicName === null ? null : "/privacidade/clinica-aurora"}
      platformName="CuraDesk"
    />,
  );
}

describe("OnboardingForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("explains a used link under the platform brand", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse(
          {
            error: {
              code: "ONBOARDING_LINK_USED",
              message: "Este link de pré-cadastro já foi utilizado ou expirou.",
            },
          },
          410,
        ),
      ),
    );

    const { container } = renderForm(null);

    await screen.findByRole("heading", { level: 1, name: "Pré-cadastro já enviado" });
    screen.getByRole("img", { name: "CuraDesk" });
    await expectNoSeriousAxeViolations(container);
  });

  it("lets the browser autofill the patient's own data", async () => {
    fakeOnboardingApi(() => jsonResponse({}, 500));
    const { container } = renderForm();

    await screen.findByRole("heading", { level: 1, name: "Pré-cadastro do paciente" });
    expect(screen.getByRole("banner").textContent).toBe("Clínica Aurora");
    const autocomplete = (label: string | RegExp) =>
      screen.getByLabelText(label).getAttribute("autocomplete");
    expect(autocomplete("Nome completo")).toBe("name");
    expect(autocomplete("Data de nascimento")).toBe("bday");
    expect(autocomplete("Telefone (WhatsApp)")).toBe("tel-national");
    expect(autocomplete("E-mail (opcional)")).toBe("email");
    expect(autocomplete("CEP")).toBe("postal-code");
    expect(autocomplete("Rua")).toBe("address-line1");
    expect(autocomplete("Complemento")).toBe("address-line2");
    expect(autocomplete("Bairro")).toBe("address-level3");
    expect(autocomplete("Cidade")).toBe("address-level2");
    expect(autocomplete("UF")).toBe("address-level1");
    expect(autocomplete("CPF (opcional)")).toBe("off");
    await expectNoSeriousAxeViolations(container);
  });

  it("marks the missing fields only after a submit, and focuses the first one", async () => {
    const fetchMock = fakeOnboardingApi(() => jsonResponse({}, 500));
    renderForm();

    const name = await screen.findByLabelText("Nome completo");
    expect(name.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("Informe seu nome completo.")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Enviar pré-cadastro" }));

    screen.getByText("Informe seu nome completo.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(name);
    screen.getByRole("alert");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    await userEvent.type(name, "Joana Ribeiro");
    expect(screen.queryByText("Informe seu nome completo.")).toBeNull();
  });

  it("asks for the privacy notice acknowledgement, links the clinic's notice, and leaves the optional consents unticked", async () => {
    const fetchMock = fakeOnboardingApi(() => jsonResponse({}, 500));
    const { container } = renderForm();

    const acknowledgement = await screen.findByRole("checkbox", {
      name: /Li e entendi o Aviso de Privacidade da Clínica Aurora/,
    });
    const noticeLinks = screen.getAllByRole("link", { name: /Aviso de Privacidade/ });
    expect(noticeLinks.map((link) => link.getAttribute("href"))).toEqual([
      "/privacidade/clinica-aurora",
      "/privacidade/clinica-aurora",
    ]);
    for (const name of [/Lembretes e avisos/, /Uso de imagem/]) {
      expect(screen.getByRole("checkbox", { name })).toHaveProperty("checked", false);
    }
    expect(screen.queryByText(/Autorizo o tratamento dos meus dados/)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Enviar pré-cadastro" }));
    screen.getByText("Confirme que leu o Aviso de Privacidade para enviar o pré-cadastro.");
    expect(acknowledgement.getAttribute("aria-invalid")).toBe("true");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await expectNoSeriousAxeViolations(container);
  });

  it("sends the masked fields as digits and thanks the patient", async () => {
    const fetchMock = fakeOnboardingApi(() =>
      jsonResponse({ data: { status: "CREATED_PATIENT", message: "ok" } }, 201),
    );
    renderForm();

    await userEvent.type(await screen.findByLabelText("Nome completo"), "Joana Ribeiro");
    await userEvent.type(screen.getByLabelText("CPF (opcional)"), "52998224725");
    expect((screen.getByLabelText("CPF (opcional)") as HTMLInputElement).value).toBe(
      "529.982.247-25",
    );
    await userEvent.type(screen.getByLabelText("Data de nascimento"), "12/05/1990");
    await userEvent.selectOptions(screen.getByLabelText("Sexo biológico"), "FEMALE");
    await userEvent.click(screen.getByLabelText("Não consta"));
    await userEvent.type(screen.getByLabelText("Telefone (WhatsApp)"), "71999998888");
    await userEvent.click(
      screen.getByRole("checkbox", { name: /Li e entendi o Aviso de Privacidade/ }),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: /Lembretes e avisos/ }));
    await userEvent.click(screen.getByRole("button", { name: "Enviar pré-cadastro" }));

    await screen.findByRole("heading", { level: 1, name: "Pré-cadastro enviado" });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    const body: unknown = JSON.parse(String(post?.[1]?.body));
    expect(body).toMatchObject({
      fullName: "Joana Ribeiro",
      cpf: "52998224725",
      birthDate: "1990-05-12",
      biologicalSex: "FEMALE",
      motherName: null,
      motherNameUnknown: true,
      phone: "71999998888",
      phoneIsWhatsapp: true,
      addressUf: "BA",
      privacyNoticeAcknowledged: true,
      optionalConsents: ["REMINDERS"],
    });
    expect(body).not.toHaveProperty("lgpdConsent");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Enviar pré-cadastro" })).toBeNull();
    });
  });
});
