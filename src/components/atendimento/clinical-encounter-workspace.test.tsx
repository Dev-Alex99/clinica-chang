import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";
import type { EncounterWorkspaceData } from "./clinical/types";
import {
  emptySidePanelResponse,
  ENCOUNTER_ID,
  encounter,
  fakeWorkspaceApi,
  jsonResponse,
  RECORD_ID,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
  SIGN_URL,
  SPECIALTY_ID,
  TRANSITION_URL,
  UNEXPECTED_RESPONSE,
} from "@/test/fixtures/clinical-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

/**
 * Serves the draft, accepts its save, answers the signature with `signResponse` and
 * finishes the encounter. Returns the transition requests the workspace sent.
 */
function fakeSignAndFinishApi(signResponse: () => Response): RequestInit[] {
  const transitions: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) {
        return jsonResponse({ data: [serverDraftRecord()] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        return jsonResponse({ data: serverDraftRecord() });
      }
      if (url === SIGN_URL) {
        return signResponse();
      }
      if (url === TRANSITION_URL) {
        transitions.push(init ?? {});
        return jsonResponse({ data: { ...encounter, status: "FINISHED", version: 4 } });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return transitions;
}

async function confirmSignAndFinish(): Promise<void> {
  const user = userEvent.setup();
  await screen.findByRole("textbox", { name: "S — Subjetivo" });
  await user.click(screen.getByRole("button", { name: "Assinar e finalizar" }));
  const dialog = screen.getByRole("dialog", { name: "Confirmar Assinatura do Prontuário" });
  await user.click(within(dialog).getByRole("button", { name: "Assinar e finalizar" }));
}

describe("ClinicalEncounterWorkspace", () => {
  it("fills the SOAP form from the prontuário returned by the API", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);

    const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });
    expect(subjective).toHaveProperty("value", "Dor torácica há dois dias");
  });

  it("shows the pt-BR error and keeps the form closed when the prontuário is malformed", async () => {
    fakeWorkspaceApi({
      data: [{ ...serverDraftRecord(), secondaryCid10Codes: "I20", professional: null }],
    });

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);

    await screen.findByText(UNEXPECTED_RESPONSE);
    expect(screen.queryByRole("textbox", { name: "S — Subjetivo" })).toBeNull();
    expect(screen.queryByDisplayValue("Dor torácica há dois dias")).toBeNull();
  });

  it("opens the configured form of a Ginecologia encounter as a read-only label, never Ultrassom", async () => {
    fakeWorkspaceApi({ data: [] });
    const ginecologia: EncounterWorkspaceData = {
      ...encounter,
      specialty: { id: SPECIALTY_ID, code: "GINECOLOGIA", namePt: "Ginecologia" },
      formKey: "CLINICA_GERAL",
    };

    renderInClinic(<ClinicalEncounterWorkspace encounter={ginecologia} />);

    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    expect(screen.getByText("Formulário: Clínica Geral")).toBeDefined();
    expect(screen.getByLabelText("Exame Físico Detalhado")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Achados por Região Anatômica" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Ultrassonografia" })).toBeNull();
  });

  it("opens the Ultrassom form when the encounter's specialty is configured for it", async () => {
    fakeWorkspaceApi({ data: [] });

    renderInClinic(<ClinicalEncounterWorkspace encounter={{ ...encounter, formKey: "ULTRASSONOGRAFIA" }} />);

    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    expect(screen.getByText("Formulário: Ultrassonografia")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Achados por Região Anatômica" })).toBeDefined();
  });

  it("shows the pt-BR error and no form when the encounter's form key is not a known form", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });

    renderInClinic(<ClinicalEncounterWorkspace encounter={{ ...encounter, formKey: "PEDIATRIA" }} />);

    await screen.findByText(UNEXPECTED_RESPONSE);
    expect(screen.queryByRole("textbox", { name: "S — Subjetivo" })).toBeNull();
  });

  it("records the vital signs of an Alergologia encounter in the O section and saves them as vitalSigns", async () => {
    const requests: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        if (init?.method === "POST" && url === "/api/v1/clinical-records") {
          requests.push(JSON.parse(String(init.body)));
          return jsonResponse({ data: serverDraftRecord() }, 201);
        }
        return url === RECORD_URL ? jsonResponse({ data: [] }) : emptySidePanelResponse(url);
      }),
    );
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={{ ...encounter, formKey: "ALERGOLOGIA" }} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    expect(screen.getByRole("heading", { name: "Sinais vitais" })).toBeDefined();
    await user.type(screen.getByLabelText("SpO2 (%)"), "97");
    await user.type(screen.getByLabelText("FR (irpm)"), "18");
    await user.click(screen.getByRole("button", { name: "Salvar Rascunho" }));

    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(requests[0]).toMatchObject({
      vitalSigns: { spo2: 97, respiratoryRate: 18 },
      specialtyPayload: { specialty: "ALERGOLOGIA" },
    });
  });

  it("reads the vital signs of a Clínica Geral draft saved in its payload, and saves them only as vitalSigns", async () => {
    const legacyDraft = serverDraftRecord();
    const saves: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        if (url === RECORD_URL) {
          return jsonResponse({
            data: [{ ...legacyDraft, specialtyPayload: { ...legacyDraft.specialtyPayload, vitals: { bpSystolic: 130 } } }],
          });
        }
        if (url === SAVE_URL && init?.method === "PATCH") {
          saves.push(JSON.parse(String(init.body)));
          return jsonResponse({ data: legacyDraft });
        }
        return emptySidePanelResponse(url);
      }),
    );
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    expect(screen.getByLabelText("PA Sistólica (mmHg)")).toHaveProperty("value", "130");
    await user.type(screen.getByLabelText("PA Diastólica (mmHg)"), "85");
    await user.click(screen.getByRole("button", { name: "Salvar Rascunho" }));

    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(saves[0]).toMatchObject({ vitalSigns: { bpSystolic: 130, bpDiastolic: 85 } });
    expect(saves[0]).toHaveProperty("specialtyPayload");
    expect(saves[0]).not.toHaveProperty("specialtyPayload.vitals");
  });

  it("creates the prontuário without a specialtyId: the server takes the encounter's specialty", async () => {
    const requests: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        if (init?.method === "POST" && url === "/api/v1/clinical-records") {
          requests.push({ url, body: JSON.parse(String(init.body)) });
          return jsonResponse({ data: serverDraftRecord() }, 201);
        }
        return jsonResponse({ data: [] });
      }),
    );
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await user.type(
      await screen.findByRole("textbox", { name: "S — Subjetivo" }),
      "Dor torácica",
    );
    await user.click(screen.getByRole("button", { name: "Salvar Rascunho" }));

    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).not.toHaveProperty("specialtyId");
    expect(requests[0]?.body).toMatchObject({
      encounterId: ENCOUNTER_ID,
      specialtyPayload: { specialty: "CLINICA_GERAL" },
    });
  });

  it("signs the prontuário and then finishes the encounter with \"Assinar e finalizar\"", async () => {
    const transitions = fakeSignAndFinishApi(() =>
      jsonResponse({
        data: { ...serverDraftRecord(), status: "SIGNED", signedAt: "2026-12-10T12:30:00.000Z" },
      }),
    );

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await confirmSignAndFinish();

    await screen.findByText("Atendimento finalizado com sucesso.");
    expect(transitions.map((request) => request.body)).toEqual([
      JSON.stringify({ targetStatus: "FINISHED", version: 3 }),
    ]);
  });

  it("does not finish the encounter when the signature fails", async () => {
    const transitions = fakeSignAndFinishApi(() =>
      jsonResponse(
        { code: "CLINICAL_RECORD_IMMUTABLE", detail: "Este prontuário já foi assinado." },
        409,
      ),
    );

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await confirmSignAndFinish();

    await screen.findByText("Este prontuário já foi assinado.");
    expect(transitions).toEqual([]);
  });
});

describe("ClinicalEncounterWorkspace leave guard", () => {
  it("asks before leaving for the queue while a document is half-written, even with the SOAP saved", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await user.click(screen.getByRole("tab", { name: /Documentos/ }));
    await user.type(
      screen.getByRole("textbox", { name: "Orientações Gerais (opcional com itens)" }),
      "Repouso relativo.",
    );
    await user.click(screen.getByRole("link", { name: "← Fila" }));

    expect(confirm).toHaveBeenCalledWith(
      "Há alterações ainda não salvas. Sair desta página mesmo assim?",
    );
  });

  it("asks before leaving while an addendum to the signed prontuário is half-written", async () => {
    fakeWorkspaceApi({
      data: [{ ...serverDraftRecord(), status: "SIGNED", signedAt: "2026-12-10T12:30:00.000Z" }],
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await user.type(
      await screen.findByRole("textbox", { name: "Motivo do Adendo *" }),
      "Resultado de exame",
    );
    await user.click(screen.getByRole("link", { name: "← Fila" }));

    expect(confirm).toHaveBeenCalledWith(
      "Há alterações ainda não salvas. Sair desta página mesmo assim?",
    );
  });
});

describe("ClinicalEncounterWorkspace context sidebar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("collapses the sidebar with \"Recolher painel\" and remembers it on the next visit", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });
    const user = userEvent.setup();

    const first = renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    const collapse = screen.getByRole("button", { name: "Recolher painel" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    await user.click(collapse);
    expect(screen.getByRole("button", { name: "Mostrar painel" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    first.unmount();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    screen.getByRole("button", { name: "Mostrar painel" });
  });

  it("keeps working, expanded by default, when the browser refuses local storage", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await user.click(screen.getByRole("button", { name: "Recolher painel" }));

    screen.getByRole("button", { name: "Mostrar painel" });
  });
});

describe("ClinicalEncounterWorkspace with a draft saved in another clinical form", () => {
  const CONVERT_URL = `/api/v1/clinical-records/${RECORD_ID}/convert-form`;
  const MISMATCH_MESSAGE =
    "O formulário clínico enviado não corresponde à especialidade do atendimento.";
  const CONVERT_LABEL = "Converter para o formulário de Clínica Geral";

  /** Saved by the old substring heuristic: an Ultrassom payload on a Clínica Geral encounter. */
  function legacyUltrasoundDraft() {
    return {
      ...serverDraftRecord(),
      schemaVersion: "ultrasound_v1",
      specialtyPayload: {
        specialty: "ULTRASSONOGRAFIA",
        schemaVersion: 1,
        examType: "Ultrassonografia Transvaginal",
        findingsByRegion: [{ region: "Útero", description: "Contornos regulares." }],
        conclusion: "Sem alterações.",
      },
    };
  }

  const PRESERVED_TEXT = [
    "Dados do formulário anterior (Ultrassonografia), convertidos em 10/12/2026:",
    "Tipo de exame: Ultrassonografia Transvaginal",
    "Achados — Útero: Contornos regulares.",
    "Conclusão: Sem alterações.",
  ].join("\n");

  function convertedDraft() {
    return { ...serverDraftRecord(), objective: PRESERVED_TEXT, updatedAt: "2026-12-10T12:20:00.000Z" };
  }

  /** Refuses every save until the draft is converted; records the requests the workspace sent. */
  function fakeLegacyDraftApi(): { readonly conversions: number; readonly saves: unknown[] } {
    const calls = { conversions: 0, saves: [] as unknown[] };
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        if (url === RECORD_URL) {
          return jsonResponse({ data: [legacyUltrasoundDraft()] });
        }
        if (url === CONVERT_URL && init?.method === "POST") {
          calls.conversions += 1;
          return jsonResponse({ data: convertedDraft(), preservedText: PRESERVED_TEXT });
        }
        if (url === SAVE_URL && init?.method === "PATCH") {
          const body: unknown = JSON.parse(String(init.body));
          calls.saves.push(body);
          if (calls.conversions === 0) {
            return jsonResponse(
              { error: { code: "SPECIALTY_FORM_MISMATCH", message: MISMATCH_MESSAGE } },
              422,
            );
          }
          return jsonResponse({ data: convertedDraft() });
        }
        return jsonResponse({ data: [] });
      }),
    );
    return calls;
  }

  it("shows the 422 in pt-BR, keeps the SOAP text and, after an explicit confirmation, converts keeping the old fields in the Objetivo", async () => {
    const calls = fakeLegacyDraftApi();
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });
    const objective = screen.getByRole("textbox", { name: "O — Objetivo" });
    await user.type(subjective, ", piora à noite");
    await user.type(objective, "Abdome flácido.");
    await user.click(screen.getByRole("button", { name: "Salvar Rascunho" }));

    const notice = await screen.findByRole("alert", { name: "Formulário clínico incompatível" });
    within(notice).getByText(MISMATCH_MESSAGE);
    expect(subjective).toHaveProperty("value", "Dor torácica há dois dias, piora à noite");

    await user.click(within(notice).getByRole("button", { name: CONVERT_LABEL }));
    const dialog = screen.getByRole("dialog", { name: `${CONVERT_LABEL}?` });
    within(dialog).getByText(/serão copiados como texto para o campo Objetivo/);
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(calls.conversions).toBe(0);
    screen.getByText("Formulário: Ultrassonografia");

    await user.click(within(notice).getByRole("button", { name: CONVERT_LABEL }));
    await user.click(
      within(screen.getByRole("dialog", { name: `${CONVERT_LABEL}?` })).getByRole("button", {
        name: "Converter",
      }),
    );

    await screen.findByText("Formulário: Clínica Geral");
    expect(calls.conversions).toBe(1);
    expect(screen.queryByRole("alert", { name: "Formulário clínico incompatível" })).toBeNull();
    expect(subjective).toHaveProperty("value", "Dor torácica há dois dias, piora à noite");
    expect(objective).toHaveProperty("value", `Abdome flácido.\n${PRESERVED_TEXT}`);

    await user.click(screen.getByRole("button", { name: "Salvar Rascunho" }));
    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(calls.saves.at(-1)).toMatchObject({
      subjective: "Dor torácica há dois dias, piora à noite",
      objective: `Abdome flácido.\n${PRESERVED_TEXT}`,
      specialtyPayload: { specialty: "CLINICA_GERAL" },
      expectedUpdatedAt: "2026-12-10T12:20:00.000Z",
    });
  });
});
