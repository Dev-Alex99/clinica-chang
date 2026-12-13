import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { buildValidCpf } from "@/test/cpf";
import { PatientPanel } from "./patient-panel";

const EXISTING_ID = "0193a1b2-0000-7000-8000-0000000000a1";
const EXISTING_CPF = buildValidCpf(235891407);
const FREE_CPF = buildValidCpf(123456789);
const EXISTING_CNS = "135792468020009";

/** A patient as `GET /api/v1/patients` lists it: 82 years old, so with legal priority 80+. */
const existingPatient = {
  id: EXISTING_ID,
  cpf: EXISTING_CPF,
  cns: EXISTING_CNS,
  fullName: "Antônio Carlos Pereira Lima",
  socialName: null,
  birthDate: "1944-03-12",
  biologicalSex: "MALE",
  motherName: "Maria Pereira",
  phone: "71992345602",
  phoneIsWhatsapp: true,
  addressCity: "Salvador",
  addressUf: "BA",
  isActive: true,
};

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The patients API as the panel sees it; POST answers 409 as a CPF unique violation does. With
 * `duplicateVisibleBeforeSave: false` the CPF lookup finds the other patient only after a save
 * (one registered meanwhile by another desk), so only the 409 can reveal it.
 */
function stubPatientsApi({
  duplicateVisibleBeforeSave = true,
  refuseFullName = false,
} = {}): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      requests.push({ url, method });
      const parsed = new URL(url, "http://localhost");
      if (parsed.pathname === "/api/v1/patients" && method === "POST" && refuseFullName) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Dados inválidos.",
              details: [{ path: "fullName", message: "Nome completo não pode ter números." }],
            },
          },
          422,
        );
      }
      if (parsed.pathname === "/api/v1/patients" && method === "POST") {
        return jsonResponse(
          {
            error: {
              code: "DUPLICATE_PATIENT",
              message: "Já existe um paciente cadastrado com este CPF nesta clínica.",
              field: "cpf",
            },
          },
          409,
        );
      }
      if (parsed.pathname === "/api/v1/patients") {
        const cpf = parsed.searchParams.get("cpf");
        const saved = requests.some((request) => request.method === "POST");
        const visible = duplicateVisibleBeforeSave || saved;
        const matches = cpf === null || (cpf === EXISTING_CPF && visible) ? [existingPatient] : [];
        return jsonResponse({
          data: matches,
          pagination: { total: matches.length, limit: 30, offset: 0 },
        });
      }
      return jsonResponse({ error: { message: "Não encontrado." } }, 404);
    }),
  );
  return requests;
}

function renderPanel() {
  return render(
    <ActiveClinicProvider displayName="Clínica Teste">
      <PatientPanel />
    </ActiveClinicProvider>,
  );
}

async function openNewPatientForm() {
  const user = userEvent.setup();
  renderPanel();
  await screen.findByText(/1 de 1 registro\(s\)/);
  await user.click(screen.getByRole("button", { name: "Novo paciente" }));
  const form = await screen.findByRole("dialog", { name: "Novo paciente", hidden: true });
  return { user, form };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PatientPanel list", () => {
  it("masks the CPF and the CNS and shows the legal priority with its words", async () => {
    stubPatientsApi();
    renderPanel();

    const row = (await screen.findByText("Antônio Carlos Pereira Lima")).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText("***.891.407-**")).toBeTruthy();
    expect(cells.queryByText(/235\.891\.407/)).toBeNull();
    expect(cells.getByText(/0009$/)).toBeTruthy();
    expect(cells.queryByText(/1357/)).toBeNull();
    expect(cells.getByText("Prioridade 80+")).toBeTruthy();
    expect(
      cells.getByRole("button", { name: "Editar cadastro de Antônio Carlos Pereira Lima" }),
    ).toBeTruthy();
    await expectNoSeriousAxeViolations(document.body);
  });
});

describe("PatientPanel form", () => {
  it("shows the invalid CPF error after the field is left, not when the form opens", async () => {
    stubPatientsApi();
    const { user, form } = await openNewPatientForm();
    const cpf = within(form).getByLabelText("CPF");

    expect(within(form).queryByText(/CPF inválido/)).toBeNull();
    expect(cpf.getAttribute("aria-invalid")).toBeNull();

    await user.type(cpf, "11111111112");
    expect(cpf).toHaveProperty("value", "111.111.111-12");
    expect(within(form).queryByText(/CPF inválido/)).toBeNull();

    await user.tab();
    expect(await within(form).findByText(/CPF inválido/)).toBeTruthy();
    expect(cpf.getAttribute("aria-invalid")).toBe("true");
  });

  it("warns that the CPF is already registered and links to that patient", async () => {
    stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    await user.type(within(form).getByLabelText("CPF"), EXISTING_CPF);
    await user.tab();

    const link = await within(form).findByRole("link", {
      name: "Ver cadastro de Antônio Carlos Pereira Lima",
    });
    expect(link.getAttribute("href")).toBe(`/recepcao/pacientes?paciente=${EXISTING_ID}`);
  });

  it("does not warn for a CPF no other patient has", async () => {
    const requests = stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    await user.type(within(form).getByLabelText("CPF"), FREE_CPF);
    await user.tab();

    await waitFor(() => {
      expect(requests.some((request) => request.url.includes(`cpf=${FREE_CPF}`))).toBe(true);
    });
    expect(within(form).queryByRole("link", { name: /Ver cadastro de/ })).toBeNull();
  });

  it("links to the existing patient when saving is refused as a duplicate", async () => {
    const requests = stubPatientsApi({ duplicateVisibleBeforeSave: false });
    const { user, form } = await openNewPatientForm();

    await user.type(
      within(form).getByLabelText("Nome completo", { exact: false }),
      "Antônio C. P. Lima",
    );
    await user.type(within(form).getByLabelText("CPF"), EXISTING_CPF);
    await user.type(
      within(form).getByLabelText("Data de nascimento", { exact: false }),
      "12/03/1944",
    );
    await user.type(
      within(form).getByLabelText("Telefone / WhatsApp", { exact: false }),
      "71992345602",
    );
    await user.click(within(form).getByLabelText("Nome da mãe desconhecido"));
    expect(within(form).queryByRole("link", { name: /Ver cadastro de/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cadastrar paciente", hidden: true }));

    await waitFor(() => {
      expect(requests.some((request) => request.method === "POST")).toBe(true);
    });
    const link = await within(form).findByRole("link", {
      name: "Ver cadastro de Antônio Carlos Pereira Lima",
    });
    expect(link.getAttribute("href")).toBe(`/recepcao/pacientes?paciente=${EXISTING_ID}`);
  });

  it("marks the required fields with the kit's mark, never a literal asterisk in their names", async () => {
    stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    for (const name of [
      "Nome completo",
      "Data de nascimento",
      "Telefone / WhatsApp",
      "Nome da mãe",
    ]) {
      expect(
        within(form).getByRole("textbox", { name, hidden: true }).hasAttribute("required"),
      ).toBe(true);
    }
    const sex = within(form).getByRole("combobox", { name: "Sexo biológico", hidden: true });
    expect(sex.hasAttribute("required")).toBe(true);

    await user.click(within(form).getByLabelText("Nome da mãe desconhecido"));
    const motherName = within(form).getByRole("textbox", { name: "Nome da mãe", hidden: true });
    expect(motherName.hasAttribute("required")).toBe(false);
  });

  it("caps the search and the names at the schema's limits", async () => {
    stubPatientsApi();
    const { form } = await openNewPatientForm();

    expect(screen.getByRole("searchbox").getAttribute("maxlength")).toBe("120");
    expect(
      within(form).getByLabelText("Nome completo", { exact: false }).getAttribute("maxlength"),
    ).toBe("200");
  });

  it("marks and focuses the field a 422 refuses, with the server's message beside it", async () => {
    stubPatientsApi({ refuseFullName: true });
    const { user, form } = await openNewPatientForm();

    const fullName = within(form).getByLabelText("Nome completo", { exact: false });
    await user.type(fullName, "Antônio 2");
    await user.type(
      within(form).getByLabelText("Data de nascimento", { exact: false }),
      "12/03/1944",
    );
    await user.type(
      within(form).getByLabelText("Telefone / WhatsApp", { exact: false }),
      "71992345602",
    );
    await user.click(within(form).getByLabelText("Nome da mãe desconhecido"));
    await user.click(screen.getByRole("button", { name: "Cadastrar paciente", hidden: true }));

    await waitFor(() => expect(document.activeElement).toBe(fullName));
    expect(fullName.getAttribute("aria-invalid")).toBe("true");
    const describedBy = (fullName.getAttribute("aria-describedby") ?? "").split(" ");
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(
      "Nome completo não pode ter números.",
    );
    // The details name the field; the 422's generic message would only repeat them.
    expect(within(form).queryByText("Dados inválidos.")).toBeNull();
  });

  it("refuses a future birth date on the client, without a request", async () => {
    const requests = stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    await user.type(within(form).getByLabelText("Nome completo", { exact: false }), "Ana Souza");
    const birthDate = within(form).getByLabelText("Data de nascimento", { exact: false });
    await user.type(birthDate, "01/01/2030");
    await user.type(
      within(form).getByLabelText("Telefone / WhatsApp", { exact: false }),
      "71992345602",
    );
    await user.click(within(form).getByLabelText("Nome da mãe desconhecido"));
    await user.click(screen.getByRole("button", { name: "Cadastrar paciente", hidden: true }));

    await waitFor(() => expect(document.activeElement).toBe(birthDate));
    expect(birthDate.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(form).getAllByText(/^Informe uma data até \d{2}\/\d{2}\/\d{4}\.$/).length,
    ).toBeGreaterThan(0);
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("shows no age badges for a birth date before the earliest year accepted", async () => {
    stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    const birthDate = within(form).getByLabelText("Data de nascimento", { exact: false });
    await user.type(birthDate, "01/01/1850");
    await user.click(screen.getByRole("button", { name: "Cadastrar paciente", hidden: true }));

    expect(
      (await within(form).findAllByText("Informe uma data a partir de 01/01/1900.")).length,
    ).toBeGreaterThan(0);
    expect(within(form).queryByText(/\d+ anos/)).toBeNull();
    expect(within(form).queryByText(/Prioridade/)).toBeNull();

    await user.clear(birthDate);
    await user.type(birthDate, "12/03/1944");
    expect(within(form).getByText(/Prioridade 80\+/)).toBeTruthy();
  });

  it("sends nothing and marks the missing required fields when saved empty", async () => {
    const requests = stubPatientsApi();
    const { user, form } = await openNewPatientForm();

    await user.click(screen.getByRole("button", { name: "Cadastrar paciente", hidden: true }));

    expect(await within(form).findByText("Informe o nome completo.")).toBeTruthy();
    expect(within(form).getByText("Informe a data de nascimento.")).toBeTruthy();
    expect(requests.some((request) => request.method === "POST")).toBe(false);
    await expectNoSeriousAxeViolations(form);
  });
});
