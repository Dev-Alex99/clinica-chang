import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDraftStore } from "./draft-store";
import { emptyDraft } from "./soap-draft";
import { SoapEditor } from "./soap-editor";

const TEMPLATES_URL = "/api/v1/templates?category=SOAP_SNIPPET";

function snippet(id: string, title: string, trigger: string | null, section: string, text: string) {
  return {
    id,
    professionalId: "prof-1",
    category: "SOAP_SNIPPET",
    scope: "PERSONAL",
    title,
    trigger,
    compatible: true,
    content: { section, text },
    isOwn: true,
    canEdit: true,
    createdAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
}

const SNIPPETS = [
  snippet("s1", "Exame normal", "exn", "O", "BEG, corado, hidratado, eupneico."),
  snippet("s2", "Nega febre", "nf", "S", "Nega febre, dispneia ou dor torácica."),
  snippet("s3", "Retorno 30 dias", "ret", "ANY", "Retorno em 30 dias com exames."),
];

function stubTemplatesApi(
  onCreate?: (body: unknown) => void,
  snippets: readonly unknown[] = SNIPPETS,
): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === "/api/v1/templates" && init?.method === "POST") {
        const body: unknown = JSON.parse(String(init.body));
        onCreate?.(body);
        return new Response(JSON.stringify({ data: snippet("s9", "Novo", "nov", "P", "x") }), {
          status: 201,
        });
      }
      const data = url === TEMPLATES_URL ? snippets : [];
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

function renderEditor() {
  const store = createDraftStore(emptyDraft("CLINICA_GERAL"));
  render(
    <SoapEditor
      store={store}
      encounterId="enc-1"
      patientBirthDate="1980-05-10"
      patientSex="FEMALE"
      isSigned={false}
      draftUpdatedAt={null}
    />,
  );
  return store;
}

describe("SoapEditor snippets", () => {
  it("links to the templates page, even before the doctor has any snippet", async () => {
    stubTemplatesApi(undefined, []);
    renderEditor();

    const link = await screen.findByRole("link", { name: "Gerenciar modelos" });
    expect(link.getAttribute("href")).toBe("/atendimento/modelos");
  });

  it("expands .exn + Tab into the snippet text at the cursor", async () => {
    stubTemplatesApi();
    const user = userEvent.setup();
    const store = renderEditor();
    const objective = screen.getByRole("textbox", { name: "O — Objetivo" });
    await screen.findByText("3 trechos SOAP disponíveis");

    await user.type(objective, "Ao exame: .exn");
    await user.keyboard("{Tab}");

    expect(store.getSnapshot().objective).toBe("Ao exame: BEG, corado, hidratado, eupneico.");
    expect(document.activeElement).toBe(objective);
  });

  it("expands the doctor's own snippet when a colleague's clinic snippet shares its trigger (review I10)", async () => {
    const colleagues = {
      ...snippet("c1", "HDA da clínica", "hda", "S", "Texto do colega."),
      professionalId: "prof-2",
      scope: "CLINIC",
      isOwn: false,
      canEdit: false,
    };
    stubTemplatesApi(undefined, [colleagues, snippet("p1", "Minha HDA", "hda", "S", "Meu texto.")]);
    const user = userEvent.setup();
    const store = renderEditor();
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });
    await screen.findByText("2 trechos SOAP disponíveis");

    await user.type(subjective, ".hda");
    await user.keyboard("{Tab}");

    expect(store.getSnapshot().subjective).toBe("Meu texto.");
  });

  it("keeps Tab moving the focus when .xyz matches no snippet", async () => {
    stubTemplatesApi();
    const user = userEvent.setup();
    const store = renderEditor();
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });
    await screen.findByText("3 trechos SOAP disponíveis");

    await user.type(subjective, "Queixa .xyz");
    await user.keyboard("{Tab}");

    expect(store.getSnapshot().subjective).toBe("Queixa .xyz");
    expect(document.activeElement).not.toBe(subjective);
  });

  it("opens with Ctrl+Space only the snippets of the field's section and inserts the chosen one", async () => {
    stubTemplatesApi();
    const user = userEvent.setup();
    const store = renderEditor();
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });
    await screen.findByText("3 trechos SOAP disponíveis");

    await user.type(subjective, "Paciente refere cefaleia. ");
    await user.keyboard("{Control>} {/Control}");

    const picker = await screen.findByRole("listbox", { name: "Buscar trecho SOAP" });
    const options = Array.from(picker.querySelectorAll('[role="option"]')).map(
      (option) => option.textContent,
    );
    expect(options).toEqual([
      expect.stringContaining("Nega febre"),
      expect.stringContaining("Retorno 30 dias"),
    ]);

    await user.keyboard("{Enter}");

    expect(store.getSnapshot().subjective).toBe(
      "Paciente refere cefaleia. Nega febre, dispneia ou dor torácica.",
    );
    expect(document.activeElement).toBe(subjective);
  });

  it("saves the selected text as a snippet of the field's section", async () => {
    const created: unknown[] = [];
    stubTemplatesApi((body) => created.push(body));
    const user = userEvent.setup();
    renderEditor();
    const plan = screen.getByRole("textbox", { name: "P — Plano Terapêutico" });
    // The action belongs to the section being edited: none shows before a field has the focus.
    expect(screen.queryAllByRole("button", { name: /^Salvar seleção/ })).toEqual([]);

    await user.type(plan, "Dipirona se dor. Hidratação oral.");
    if (!(plan instanceof HTMLTextAreaElement)) {
      throw new Error("The P field must be a textarea");
    }
    plan.setSelectionRange(17, 33);
    const saveActions = screen.getAllByRole("button", { name: /^Salvar seleção/ });
    expect(saveActions.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Salvar seleção como trecho de P",
    ]);
    await user.click(saveActions[0] ?? plan);
    await user.type(screen.getByRole("textbox", { name: "Nome do trecho" }), "Hidratação");
    await user.type(screen.getByRole("textbox", { name: "Atalho (opcional)" }), "hid");
    await user.click(screen.getByRole("button", { name: "Salvar trecho" }));

    await screen.findByText("Trecho “Hidratação” salvo. Digite .hid e Tab para usar.");
    expect(created).toEqual([
      {
        category: "SOAP_SNIPPET",
        title: "Hidratação",
        trigger: "hid",
        content: { section: "P", text: "Hidratação oral." },
      },
    ]);
  });
});
