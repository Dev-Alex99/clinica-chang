import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminDashboardClient } from "./admin-dashboard-client";

const SPECIALTY_ID = "0193a1b2-0000-7000-8000-0000000000a1";

/** A specialty exactly as the admin API serializes it. */
function serverSpecialty(overrides: Record<string, unknown> = {}) {
  return {
    id: SPECIALTY_ID,
    code: "ULTRASSONOGRAFIA",
    namePt: "Ultrassonografia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "ultrasound_v1",
    defaultDurationMin: 30,
    defaultFollowUpDays: null,
    isActive: true,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/** Serves the overview with one Ultrassom specialty and echoes specialty mutations. */
function fakeAdminApi(): CapturedRequest[] {
  const mutations: CapturedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/v1/admin/specialties") && method !== "GET") {
        const body: unknown = JSON.parse(String(init?.body));
        mutations.push({ method, url, body });
        return jsonResponse({ data: serverSpecialty({ namePt: "Ginecologia" }) }, 201);
      }
      if (url === "/api/v1/admin/overview") {
        return jsonResponse({
          data: {
            specialties: [serverSpecialty()],
            rooms: [],
            professionals: [],
            todayOperationalCounts: {
              dateBahia: "2026-12-10",
              totalAppointments: 0,
              waiting: 0,
              inProgress: 0,
              finished: 0,
            },
          },
        });
      }
      return jsonResponse({ error: { message: "Indisponível no teste." } }, 503);
    }),
  );
  return mutations;
}

describe("AdminDashboardClient — specialty clinical form", () => {
  it("creates a medical specialty with Clínica Geral when the admin does not pick a form", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<AdminDashboardClient />);

    await user.click(await screen.findByRole("button", { name: "+ Nova Especialidade" }));
    const form = screen.getByRole("form", { name: "Cadastrar Especialidade" });
    await user.type(within(form).getByRole("textbox", { name: /Nome/ }), "Ginecologia");
    expect(within(form).getByRole("combobox", { name: /Formulário clínico/ })).toHaveProperty(
      "value",
      "CLINICA_GERAL",
    );
    await user.click(within(form).getByRole("button", { name: "Salvar" }));

    await screen.findByText("Especialidade Ginecologia cadastrada com sucesso.");
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ name: "Ginecologia", formKey: "CLINICA_GERAL" }),
      }),
    ]);
  });

  it("offers Ginecologia/Obstetrícia as a clinical form and saves its key", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<AdminDashboardClient />);

    await user.click(await screen.findByRole("button", { name: "+ Nova Especialidade" }));
    const form = screen.getByRole("form", { name: "Cadastrar Especialidade" });
    await user.type(within(form).getByRole("textbox", { name: /Nome/ }), "Ginecologia");
    await user.selectOptions(
      within(form).getByRole("combobox", { name: /Formulário clínico/ }),
      within(form).getByRole("option", { name: "Ginecologia/Obstetrícia" }),
    );
    await user.click(within(form).getByRole("button", { name: "Salvar" }));

    await screen.findByText("Especialidade Ginecologia cadastrada com sucesso.");
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ name: "Ginecologia", formKey: "GINECOLOGIA_OBSTETRICIA" }),
      }),
    ]);
  });

  it("asks no clinical form for a psychology specialty", async () => {
    fakeAdminApi();
    const user = userEvent.setup();
    render(<AdminDashboardClient />);

    await user.click(await screen.findByRole("button", { name: "+ Nova Especialidade" }));
    const form = screen.getByRole("form", { name: "Cadastrar Especialidade" });
    await user.selectOptions(
      within(form).getByRole("combobox", { name: /Tipo de Prontuário/ }),
      "PSYCHOLOGY",
    );

    expect(within(form).queryByRole("combobox", { name: /Formulário clínico/ })).toBeNull();
  });

  it("edits the clinical form of an existing specialty, starting from its configured form", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<AdminDashboardClient />);

    await user.click(
      await screen.findByRole("button", { name: "Editar especialidade Ultrassonografia" }),
    );
    const form = screen.getByRole("form", { name: "Editar Especialidade" });
    const formSelect = within(form).getByRole("combobox", { name: /Formulário clínico/ });
    expect(formSelect).toHaveProperty("value", "ULTRASSONOGRAFIA");
    await user.selectOptions(formSelect, "ALERGOLOGIA");
    await user.click(within(form).getByRole("button", { name: "Salvar" }));

    await screen.findByText("Especialidade Ginecologia atualizada com sucesso.");
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "PATCH",
        url: `/api/v1/admin/specialties/${SPECIALTY_ID}`,
        body: expect.objectContaining({ formKey: "ALERGOLOGIA" }),
      }),
    ]);
  });

  it("sets the default return interval the one-click close proposes", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<AdminDashboardClient />);

    await user.click(
      await screen.findByRole("button", { name: "Editar especialidade Ultrassonografia" }),
    );
    const form = screen.getByRole("form", { name: "Editar Especialidade" });
    await user.type(within(form).getByRole("spinbutton", { name: "Retorno padrão (dias)" }), "60");
    await user.click(within(form).getByRole("button", { name: "Salvar" }));

    await screen.findByText("Especialidade Ginecologia atualizada com sucesso.");
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({ defaultFollowUpDays: 60 }),
      }),
    ]);
  });
});
