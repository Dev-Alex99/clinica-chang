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
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url === "/api/v1/templates") {
        return jsonResponse({ data: stored.map(toDto) });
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
  return { patches, deletions, shares };
}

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

    screen.getByText("Modelos não devem conter dados de pacientes.");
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
    await user.click(within(row).getByRole("button", { name: "Compartilhar com a clínica" }));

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
    await user.click(within(row).getByRole("button", { name: "Excluir" }));
    const dialog = screen.getByRole("dialog", { name: 'Excluir o modelo "Rinite alérgica"?' });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(api.deletions).toEqual([]);

    await user.click(within(row).getByRole("button", { name: "Excluir" }));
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
});
