import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TemplateStrip } from "./template-strip";

const OWN_ID = "0193a1b2-0000-7000-8000-000000000041";
const SHARED_ID = "0193a1b2-0000-7000-8000-000000000042";
const LEGACY_ID = "0193a1b2-0000-7000-8000-000000000043";

function template(id: string, title: string, overrides: Record<string, unknown>) {
  return {
    id,
    professionalId: "prof-1",
    category: "EXAM_REQUEST",
    scope: "PERSONAL",
    title,
    trigger: null,
    compatible: true,
    content: { exams: ["Hemograma"] },
    isOwn: true,
    canEdit: true,
    createdAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeApi() {
  const patches: unknown[] = [];
  const own = template(OWN_ID, "Check-up pessoal", {});
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === "PATCH" && typeof init.body === "string") {
        const body: unknown = JSON.parse(init.body);
        patches.push(body);
        return jsonResponse({ data: { ...own, title: "Check-up anual" } });
      }
      if (String(input) === "/api/v1/templates?category=EXAM_REQUEST") {
        return jsonResponse({
          data: [
            own,
            template(SHARED_ID, "Check-up da clínica", {
              scope: "CLINIC",
              isOwn: false,
              canEdit: false,
            }),
            template(LEGACY_ID, "Modelo antigo", { compatible: false, content: null }),
          ],
        });
      }
      return jsonResponse({ data: [] });
    }),
  );
  return { patches };
}

describe("TemplateStrip", () => {
  it("badges clinic templates, refuses to apply incompatible ones and edits with the current form", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const onApply = vi.fn();
    const onSuccess = vi.fn();
    render(
      <TemplateStrip
        documentType="EXAM_REQUEST"
        buildContent={() => ({ exams: ["Hemograma", "TSH"] })}
        onApply={onApply}
        onError={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    await screen.findByRole("button", { name: "Check-up da clínica" });
    expect(screen.getByRole("link", { name: "Gerenciar modelos" }).getAttribute("href")).toBe(
      "/atendimento/modelos",
    );
    screen.getByText("Clínica");
    expect(
      screen.queryByRole("button", { name: "Mais ações para o modelo Check-up da clínica" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Modelo antigo" })).toBeNull();
    screen.getByText("Modelo antigo · Modelo incompatível — edite ou remova");

    await user.click(
      screen.getByRole("button", { name: "Mais ações para o modelo Check-up pessoal" }),
    );
    const menu = screen.getByRole("menu", {
      name: "Mais ações para o modelo Check-up pessoal",
      hidden: true,
    });
    await user.click(within(menu).getByRole("menuitem", { name: "Editar", hidden: true }));
    const title = screen.getByRole("textbox", { name: "Título do modelo" });
    await user.clear(title);
    await user.type(title, "Check-up anual");
    await user.click(
      screen.getByRole("checkbox", { name: "Substituir o conteúdo pelo formulário atual" }),
    );
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("button", { name: "Check-up anual" });
    expect(api.patches).toEqual([
      { title: "Check-up anual", content: { exams: ["Hemograma", "TSH"] } },
    ]);
    expect(onSuccess).toHaveBeenLastCalledWith('Modelo "Check-up anual" atualizado.');
  });
});
