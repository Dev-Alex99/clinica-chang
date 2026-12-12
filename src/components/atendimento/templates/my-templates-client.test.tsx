import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MyTemplatesClient } from "./my-templates-client";

const SNIPPET_ID = "0193a1b2-0000-7000-8000-000000000031";
const KIT_ID = "0193a1b2-0000-7000-8000-000000000032";
const SHARED_ID = "0193a1b2-0000-7000-8000-000000000033";

interface FakeTemplate {
  readonly id: string;
  readonly category: string;
  readonly scope: "PERSONAL" | "CLINIC";
  readonly title: string;
  readonly trigger: string | null;
  readonly content: Record<string, unknown> | null;
  readonly isOwn: boolean;
  readonly canEdit: boolean;
}

function toDto(template: FakeTemplate) {
  return {
    ...template,
    professionalId: "prof-1",
    compatible: template.content !== null,
    createdAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const patchSchema = z.object({
  title: z.string().optional(),
  trigger: z.string().nullable().optional(),
  content: z.record(z.unknown()).optional(),
});

/** In-memory `/api/v1/templates`: list, PATCH, share and DELETE, recording what the page sent. */
function fakeTemplatesApi(initial: readonly FakeTemplate[]) {
  let stored: FakeTemplate[] = [...initial];
  const patches: unknown[] = [];
  const deletions: string[] = [];
  const shares: string[] = [];
  const creations: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url === "/api/v1/templates") {
        return jsonResponse({ data: stored.map(toDto) });
      }
      if (method === "POST" && url === "/api/v1/templates" && typeof init?.body === "string") {
        const body = createSchema.parse(JSON.parse(init.body));
        creations.push(body);
        const created: FakeTemplate = {
          id: `created-${creations.length}`,
          category: body.category,
          scope: "PERSONAL",
          title: body.title,
          trigger: body.trigger ?? null,
          content: body.content,
          isOwn: true,
          canEdit: true,
        };
        stored = [...stored, created];
        return jsonResponse({ data: toDto(created) }, 201);
      }
      const match = /^\/api\/v1\/templates\/([^/]+)(\/share)?$/.exec(url);
      const current = stored.find((template) => template.id === match?.[1]);
      if (match === null || current === undefined) {
        return jsonResponse({ error: { message: "Modelo clínico não encontrado." } }, 404);
      }
      if (method === "PATCH" && typeof init?.body === "string") {
        const body: unknown = JSON.parse(init.body);
        patches.push(body);
        const change = patchSchema.parse(body);
        const updated: FakeTemplate = {
          ...current,
          title: change.title ?? current.title,
          trigger: change.trigger === undefined ? current.trigger : change.trigger,
          content: change.content ?? current.content,
        };
        stored = stored.map((template) => (template.id === current.id ? updated : template));
        return jsonResponse({ data: toDto(updated) });
      }
      if (method === "POST" && match[2] === "/share") {
        shares.push(current.id);
        const copy: FakeTemplate = { ...current, id: `${current.id}-clinic`, scope: "CLINIC" };
        stored = [...stored, copy];
        return jsonResponse({ data: toDto(copy) }, 201);
      }
      if (method === "DELETE") {
        deletions.push(current.id);
        stored = stored.filter((template) => template.id !== current.id);
        return jsonResponse({ data: { id: current.id, deleted: true } });
      }
      return jsonResponse({ error: { message: "Método não suportado." } }, 405);
    }),
  );
  return { patches, deletions, shares, creations };
}

const createSchema = z.object({
  category: z.string(),
  title: z.string(),
  trigger: z.string().nullable().optional(),
  content: z.record(z.unknown()),
});

/** Opens the row's "Mais ações" menu and chooses `action`. */
async function chooseRowAction(
  user: ReturnType<typeof userEvent.setup>,
  row: HTMLElement,
  title: string,
  action: string,
): Promise<void> {
  await user.click(within(row).getByRole("button", { name: `Mais ações para ${title}` }));
  await user.click(within(row).getByRole("menuitem", { name: action, hidden: true }));
}

const MEDICAL_WORDS =
  /SOAP|receita|medicamento|exame|atestado|laudo|ultrassonografia|CID|prescri|imunoterapia|sinais vitais/i;

const SNIPPET: FakeTemplate = {
  id: SNIPPET_ID,
  category: "SOAP_SNIPPET",
  scope: "PERSONAL",
  title: "IVAS — anamnese",
  trigger: "ivas",
  content: { section: "S", text: "Nega febre." },
  isOwn: true,
  canEdit: true,
};

const KIT: FakeTemplate = {
  id: KIT_ID,
  category: "PRESCRIPTION",
  scope: "PERSONAL",
  title: "Rinite alérgica",
  trigger: null,
  content: { items: [{ medication: "Budesonida 50mcg spray nasal" }] },
  isOwn: true,
  canEdit: true,
};

const SHARED: FakeTemplate = {
  id: SHARED_ID,
  category: "EXAM_REQUEST",
  scope: "CLINIC",
  title: "Check-up da clínica",
  trigger: null,
  content: { exams: ["Hemograma"] },
  isOwn: false,
  canEdit: false,
};

describe("MyTemplatesClient (Meus modelos)", () => {
  it("lists templates by category with the clinic badge, the patient-data notice and a search", async () => {
    const user = userEvent.setup();
    fakeTemplatesApi([
      SNIPPET,
      KIT,
      SHARED,
      { ...KIT, id: "old", title: "Modelo antigo", content: null },
    ]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    screen.getByText(/Mantenha os modelos genéricos/);
    const exams = await screen.findByRole("region", { name: "Pedidos de exame" });
    const sharedRow = within(exams).getByRole("listitem", { name: "Check-up da clínica" });
    within(sharedRow).getByText("Clínica");
    expect(within(sharedRow).queryByRole("button", { name: "Editar" })).toBeNull();
    screen.getByText("Modelo incompatível — edite ou remova");

    await user.type(screen.getByRole("searchbox", { name: "Buscar modelo" }), "ivas");
    expect(screen.queryByRole("listitem", { name: "Rinite alérgica" })).toBeNull();
    screen.getByRole("listitem", { name: "IVAS — anamnese" });
  });

  it("edits a snippet inline and sends only the template's fields", async () => {
    const user = userEvent.setup();
    const api = fakeTemplatesApi([SNIPPET]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    const row = await screen.findByRole("listitem", { name: "IVAS — anamnese" });
    await user.click(within(row).getByRole("button", { name: "Editar" }));
    const text = within(row).getByRole("textbox", { name: "Texto do trecho" });
    await user.clear(text);
    await user.type(text, "Nega febre e dispneia.");
    await user.click(within(row).getByRole("button", { name: "Salvar alterações" }));

    await screen.findByText('Modelo "IVAS — anamnese" atualizado.');
    expect(api.patches).toEqual([
      {
        title: "IVAS — anamnese",
        trigger: "ivas",
        content: { section: "S", text: "Nega febre e dispneia." },
      },
    ]);
  });

  it("shares a personal template with the clinic", async () => {
    const user = userEvent.setup();
    const api = fakeTemplatesApi([KIT]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    const row = await screen.findByRole("listitem", { name: "Rinite alérgica" });
    await chooseRowAction(user, row, "Rinite alérgica", "Compartilhar com a clínica");

    await screen.findByText('Modelo "Rinite alérgica" compartilhado com a clínica.');
    expect(api.shares).toEqual([KIT_ID]);
    const kits = screen.getByRole("region", { name: "Kits de receita" });
    expect(within(kits).getAllByRole("listitem", { name: "Rinite alérgica" })).toHaveLength(2);
    within(kits).getByText("Clínica");
  });

  it("asks for confirmation before deleting, and deletes only once confirmed", async () => {
    const user = userEvent.setup();
    const api = fakeTemplatesApi([KIT]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    const row = await screen.findByRole("listitem", { name: "Rinite alérgica" });
    // Spec 05, D4: a destructive action is never a row's visible default.
    expect(within(row).queryByRole("button", { name: "Excluir" })).toBeNull();
    await chooseRowAction(user, row, "Rinite alérgica", "Excluir");
    const dialog = screen.getByRole("dialog", { name: 'Excluir o modelo "Rinite alérgica"?' });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(api.deletions).toEqual([]);

    await chooseRowAction(user, row, "Rinite alérgica", "Excluir");
    await user.click(
      within(screen.getByRole("dialog", { name: 'Excluir o modelo "Rinite alérgica"?' })).getByRole(
        "button",
        {
          name: "Excluir",
        },
      ),
    );
    await screen.findByText('Modelo "Rinite alérgica" removido.');
    expect(api.deletions).toEqual([KIT_ID]);
    expect(screen.queryByRole("listitem", { name: "Rinite alérgica" })).toBeNull();
  });

  it("is the Modelos page, with a creation action for each type a doctor writes here", async () => {
    const user = userEvent.setup();
    const api = fakeTemplatesApi([]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    screen.getByRole("heading", { level: 1, name: "Modelos" });
    for (const label of [
      "Novo medicamento favorito",
      "Novo pedido de exame",
      "Novo atestado",
      "Novo laudo de ultrassonografia",
      "Novo trecho SOAP",
    ]) {
      await screen.findByRole("button", { name: label });
    }
    // A kit needs its medications, which only the prescription builder adds.
    const kits = screen.getByRole("region", { name: "Kits de receita" });
    expect(within(kits).queryByRole("button", { name: /^Novo/ })).toBeNull();

    const exams = screen.getByRole("region", { name: "Pedidos de exame" });
    await user.click(within(exams).getByRole("button", { name: "Novo pedido de exame" }));
    await user.type(within(exams).getByRole("textbox", { name: "Título do modelo" }), "Rotina");
    await user.type(
      within(exams).getByRole("textbox", { name: "Exames (um por linha)" }),
      "Hemograma",
    );
    await user.click(within(exams).getByRole("button", { name: "Criar modelo" }));

    await screen.findByText('Modelo "Rotina" criado.');
    expect(api.creations).toEqual([
      { category: "EXAM_REQUEST", title: "Rotina", content: { exams: ["Hemograma"] } },
    ]);
    within(exams).getByRole("listitem", { name: "Rotina" });
  });

  it("explains what templates are and how to create them, here or during the consult", async () => {
    fakeTemplatesApi([]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    screen.getByText(
      /Textos e receitas que você reutiliza para escrever menos durante o atendimento\./,
    );
    screen.getByText(/Crie um aqui com os botões “Novo…” ou salve na consulta/);
    screen.getByText(/Mantenha os modelos genéricos: os dados de cada paciente/);
    expect(screen.queryByText(/não devem conter/)).toBeNull();
    await screen.findByRole("region", { name: "Kits de receita" });
  });

  it("explains each empty section with an example and where the consult uses it", async () => {
    fakeTemplatesApi([]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    const expectations: readonly (readonly [string, RegExp, RegExp])[] = [
      ["Kits de receita", /Ex\.: um kit “Rinite alérgica”/, /“Salvar como modelo”/],
      ["Medicamentos favoritos", /Ex\.:/, /estrela “Salvar como favorito”/],
      ["Pedidos de exame", /Ex\.: “Check-up anual”/, /Solicitação de exames/],
      ["Atestados", /Ex\.:/, /Atestado médico/],
      ["Laudos de ultrassonografia", /Ex\.:/, /“Meus modelos deste exame”/],
      ["Trechos SOAP", /Ex\.:/, /digite um ponto e o atalho e aperte Tab/],
    ];
    for (const [section, example, usage] of expectations) {
      const region = await screen.findByRole("region", { name: section });
      within(region).getByText(example);
      within(region).getByText(usage);
    }
  });

  it("shortens the explanation to one line once a section has templates", async () => {
    fakeTemplatesApi([SNIPPET]);
    render(<MyTemplatesClient domain="MEDICAL" />);

    const snippets = await screen.findByRole("region", { name: "Trechos SOAP" });
    await within(snippets).findByRole("listitem", { name: "IVAS — anamnese" });
    within(snippets).getByText(/Na evolução, digite um ponto e o atalho e aperte Tab/);
    expect(within(snippets).queryByText(/Ex\.:/)).toBeNull();
    // A section still empty keeps its example.
    within(screen.getByRole("region", { name: "Pedidos de exame" })).getByText(/Ex\.:/);
  });

  it("tells an administrator without a council where clinic templates come from", async () => {
    fakeTemplatesApi([]);
    render(<MyTemplatesClient domain={null} />);

    screen.getByText(/Modelos que os profissionais compartilharam com a clínica/);
    await screen.findByRole("region", { name: "Kits de receita" });
    expect(screen.queryByText(/Crie um aqui/)).toBeNull();
  });

  it("explains session templates to a psychologist, with nothing medical on the page", async () => {
    fakeTemplatesApi([]);
    const { container } = render(<MyTemplatesClient domain="PSYCHOLOGY" />);

    const sessions = await screen.findByRole("region", { name: "Modelos de sessão" });
    within(sessions).getByText(/Ex\.:/);
    within(sessions).getByText(/“Aplicar modelo”/);
    screen.getByText(/Textos que você reutiliza para escrever menos no registro da sessão\./);
    expect(container.textContent).not.toMatch(MEDICAL_WORDS);
  });

  it("shows a psychologist only session templates, with nothing medical on the page", async () => {
    fakeTemplatesApi([
      {
        id: "session-1",
        category: "PSYCHOLOGY_SESSION",
        scope: "PERSONAL",
        title: "Primeira sessão",
        trigger: null,
        content: { fields: { demandOrComplaint: "Ansiedade" } },
        isOwn: true,
        canEdit: true,
      },
    ]);
    const { container } = render(<MyTemplatesClient domain="PSYCHOLOGY" />);

    await screen.findByRole("listitem", { name: "Primeira sessão" });
    screen.getByRole("heading", { level: 1, name: "Modelos" });
    screen.getByRole("button", { name: "Novo modelo de sessão" });
    expect(screen.getAllByRole("region")).toHaveLength(1);
    screen.getByRole("region", { name: "Modelos de sessão" });
    expect(container.textContent).not.toMatch(MEDICAL_WORDS);
  });
});
