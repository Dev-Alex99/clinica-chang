import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClinicSettingsPanel } from "./clinic-settings-panel";

const SETTINGS = {
  clinicId: "00000000-0000-7000-8000-000000000001",
  slug: "clinica-chang",
  displayName: "Clínica Chang",
  legalName: "Clínica Chang",
  cnpj: "51.534.778/0001-11",
  cnes: null,
  addressStreet: "Rua Roque Reinaldo",
  addressNumber: "11",
  addressComplement: null,
  addressNeighborhood: "Ruy Falcão",
  addressCep: "45890000",
  addressUf: "BA",
  city: "Pau Brasil",
  phone: null,
  email: null,
  dpoName: null,
  dpoEmail: null,
  dpoPhone: null,
  verificationPrefix: "CC",
  receptionPreTriageEnabled: true,
  tvShowFullNamesEnabled: false,
  voiceDictationEnabled: false,
  updatedAt: "2026-12-10T12:00:00.000Z",
};

/** In-memory fake of GET/PATCH /api/v1/admin/settings; a prefix of another clinic is taken. */
function stubSettingsApi(): { readonly patches: unknown[] } {
  const patches: unknown[] = [];
  let current = SETTINGS;
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") {
      return Promise.resolve(Response.json({ settings: current }));
    }
    const body: unknown = JSON.parse(String(init.body));
    patches.push(body);
    if (
      typeof body === "object" &&
      body !== null &&
      "verificationPrefix" in body &&
      body.verificationPrefix === "XY"
    ) {
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: "VERIFICATION_PREFIX_TAKEN",
              message: "Este prefixo de verificação já é usado por outra clínica. Escolha outro.",
            },
          },
          { status: 409 },
        ),
      );
    }
    const boolField = (key: string, fallback: boolean): boolean => {
      if (typeof body === "object" && body !== null && key in body) {
        const value: unknown = Reflect.get(body, key);
        if (typeof value === "boolean") {
          return value;
        }
      }
      return fallback;
    };
    current = {
      ...current,
      addressNumber: "12",
      receptionPreTriageEnabled: boolField(
        "receptionPreTriageEnabled",
        current.receptionPreTriageEnabled,
      ),
      tvShowFullNamesEnabled: boolField("tvShowFullNamesEnabled", current.tvShowFullNamesEnabled),
      voiceDictationEnabled: boolField("voiceDictationEnabled", current.voiceDictationEnabled),
      updatedAt: "2026-12-10T13:00:00.000Z",
    };
    return Promise.resolve(Response.json({ settings: current }));
  });
  return { patches };
}

describe("ClinicSettingsPanel", () => {
  it("edits the clinic's structured address and reports the save", async () => {
    const api = stubSettingsApi();
    const user = userEvent.setup();
    render(<ClinicSettingsPanel />);

    const number = await screen.findByRole("textbox", { name: "Número" });
    expect(screen.getByRole("textbox", { name: "CEP" })).toBe(screen.getByDisplayValue("45890000"));
    await user.clear(number);
    await user.type(number, "12");
    await user.click(screen.getByRole("button", { name: "Salvar dados da clínica" }));

    expect(
      await screen.findByText("Dados atualizados — os novos PDFs já usarão estas informações."),
    ).toBeDefined();
    expect(api.patches).toEqual([
      expect.objectContaining({
        addressStreet: "Rua Roque Reinaldo",
        addressNumber: "12",
        addressUf: "BA",
        cnes: "",
      }),
    ]);
  });

  it("lets the admin turn off reception pre-triage", async () => {
    const api = stubSettingsApi();
    const user = userEvent.setup();
    render(<ClinicSettingsPanel />);

    const toggle = await screen.findByRole("checkbox", {
      name: "A recepção registra a triagem (motivo e sinais vitais)",
    });
    expect(toggle).toHaveProperty("checked", true);
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "Salvar dados da clínica" }));

    await screen.findByText("Dados atualizados — os novos PDFs já usarão estas informações.");
    expect(api.patches).toEqual([expect.objectContaining({ receptionPreTriageEnabled: false })]);
  });

  it("shows LGPD risk notices when enabling TV full names and voice dictation and saves both flags", async () => {
    const api = stubSettingsApi();
    const user = userEvent.setup();
    render(<ClinicSettingsPanel />);

    const tvToggle = await screen.findByRole("checkbox", {
      name: "Exibir nome completo na TV da recepção",
    });
    const voiceToggle = screen.getByRole("checkbox", {
      name: "Habilitar ditado por voz no atendimento",
    });
    expect(tvToggle).toHaveProperty("checked", false);
    expect(voiceToggle).toHaveProperty("checked", false);
    expect(screen.queryByText("Risco de exposição na sala de espera (LGPD)")).toBeNull();
    expect(screen.queryByText("Processamento de áudio pelo navegador (LGPD)")).toBeNull();

    await user.click(tvToggle);
    expect(screen.getByText("Risco de exposição na sala de espera (LGPD)")).toBeDefined();

    await user.click(voiceToggle);
    expect(screen.getByText("Processamento de áudio pelo navegador (LGPD)")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Salvar dados da clínica" }));
    await screen.findByText("Dados atualizados — os novos PDFs já usarão estas informações.");
    expect(api.patches).toEqual([
      expect.objectContaining({
        tvShowFullNamesEnabled: true,
        voiceDictationEnabled: true,
      }),
    ]);
  });

  it("edits the encarregado (DPO) and links the clinic's privacy notice", async () => {
    const api = stubSettingsApi();
    const user = userEvent.setup();
    render(<ClinicSettingsPanel />);

    const name = await screen.findByRole("textbox", { name: "Nome do encarregado" });
    expect(
      screen.getByRole("link", { name: "Ver o Aviso de Privacidade" }).getAttribute("href"),
    ).toBe("/privacidade/clinica-chang");
    await user.type(name, "Ana Encarregada");
    await user.type(
      screen.getByRole("textbox", { name: "E-mail do encarregado" }),
      "dpo@clinica.test",
    );
    await user.click(screen.getByRole("button", { name: "Salvar dados da clínica" }));

    await screen.findByText("Dados atualizados — os novos PDFs já usarão estas informações.");
    expect(api.patches).toEqual([
      expect.objectContaining({
        dpoName: "Ana Encarregada",
        dpoEmail: "dpo@clinica.test",
        dpoPhone: "",
      }),
    ]);
  });

  it("shows the server's refusal of a verification prefix another clinic uses", async () => {
    stubSettingsApi();
    const user = userEvent.setup();
    render(<ClinicSettingsPanel />);

    const prefix = await screen.findByRole("textbox", { name: "Prefixo de verificação" });
    await user.clear(prefix);
    await user.type(prefix, "XY");
    await user.click(screen.getByRole("button", { name: "Salvar dados da clínica" }));

    expect(
      await screen.findByText(
        "Este prefixo de verificação já é usado por outra clínica. Escolha outro.",
      ),
    ).toBeDefined();
  });
});
