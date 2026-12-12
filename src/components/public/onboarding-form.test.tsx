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
  return render(<OnboardingForm token={TOKEN} clinicName={clinicName} platformName="CuraDesk" />);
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
    await userEvent.type(screen.getByLabelText("Data de nascimento"), "1990-05-12");
    await userEvent.selectOptions(screen.getByLabelText("Sexo biológico"), "FEMALE");
    await userEvent.click(screen.getByLabelText("Não consta"));
    await userEvent.type(screen.getByLabelText("Telefone (WhatsApp)"), "71999998888");
    await userEvent.click(screen.getByLabelText(/Autorizo o tratamento dos meus dados/));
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
      lgpdConsent: true,
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Enviar pré-cadastro" })).toBeNull();
    });
  });
});
