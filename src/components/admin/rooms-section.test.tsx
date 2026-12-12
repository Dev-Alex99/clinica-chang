import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RoomsSection } from "./rooms-section";

const SPECIALTY_ID = "0193a1b2-0000-7000-8000-0000000000a1";
const ROOM_ID = "0193a1b2-0000-7000-8000-0000000000b1";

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

function serverRoom(overrides: Record<string, unknown> = {}) {
  return {
    id: ROOM_ID,
    code: "C01",
    namePt: "Consultório 01",
    roomType: "GENERAL",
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

/**
 * Serves the overview with one room and one Ultrassom specialty, echoes specialty mutations,
 * and answers room mutations with the room as the body asks.
 */
function fakeAdminApi(): CapturedRequest[] {
  const mutations: CapturedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        const body: unknown = init?.body === undefined ? null : JSON.parse(String(init.body));
        mutations.push({ method, url, body });
      }
      if (url.startsWith("/api/v1/admin/specialties") && method !== "GET") {
        return jsonResponse({ data: serverSpecialty({ namePt: "Ginecologia" }) }, 201);
      }
      if (url.startsWith("/api/v1/admin/rooms/") && method === "PATCH") {
        return jsonResponse({ data: serverRoom({ isActive: false }) });
      }
      if (url.startsWith("/api/v1/admin/rooms/") && method === "DELETE") {
        return jsonResponse(
          { error: { code: "IN_USE", message: "Consultório com histórico." } },
          409,
        );
      }
      if (url === "/api/v1/admin/overview") {
        return jsonResponse({
          data: {
            specialties: [serverSpecialty()],
            rooms: [serverRoom()],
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

describe("RoomsSection — specialty clinical form", () => {
  it("creates a medical specialty with Clínica Geral when the admin does not pick a form", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<RoomsSection />);

    await user.click(await screen.findByRole("button", { name: "Nova especialidade" }));
    const form = screen.getByRole("form", { name: "Nova especialidade" });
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
    render(<RoomsSection />);

    await user.click(await screen.findByRole("button", { name: "Nova especialidade" }));
    const form = screen.getByRole("form", { name: "Nova especialidade" });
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
    render(<RoomsSection />);

    await user.click(await screen.findByRole("button", { name: "Nova especialidade" }));
    const form = screen.getByRole("form", { name: "Nova especialidade" });
    await user.selectOptions(
      within(form).getByRole("combobox", { name: /Tipo de prontuário/ }),
      "PSYCHOLOGY",
    );

    expect(within(form).queryByRole("combobox", { name: /Formulário clínico/ })).toBeNull();
  });

  it("edits the clinical form of an existing specialty, starting from its configured form", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<RoomsSection />);

    await user.click(
      await screen.findByRole("button", { name: "Editar especialidade Ultrassonografia" }),
    );
    const form = screen.getByRole("form", { name: "Editar especialidade" });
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
    render(<RoomsSection />);

    await user.click(
      await screen.findByRole("button", { name: "Editar especialidade Ultrassonografia" }),
    );
    const form = screen.getByRole("form", { name: "Editar especialidade" });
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

/** Opens a row's "Mais ações" menu and returns the names of its items. */
async function openRowMenu(user: UserEvent, label: string): Promise<(string | null)[]> {
  await user.click(await screen.findByRole("button", { name: label }));
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

describe("RoomsSection — row actions", () => {
  it("shows Editar on the row and keeps Inativar and Excluir in the actions menu", async () => {
    fakeAdminApi();
    const user = userEvent.setup();
    render(<RoomsSection />);

    expect(
      await screen.findByRole("button", { name: "Editar consultório Consultório 01" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Inativar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Excluir/ })).toBeNull();
    expect(await openRowMenu(user, "Mais ações para o consultório Consultório 01")).toEqual([
      "Inativar",
      "Excluir",
    ]);
  });

  it("deactivates a room only after the admin confirms it", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<RoomsSection />);

    await openRowMenu(user, "Mais ações para o consultório Consultório 01");
    await user.click(screen.getByRole("menuitem", { name: "Inativar" }));
    expect(mutations).toEqual([]);

    const dialog = screen.getByRole("dialog", { name: "Inativar o consultório C01?" });
    await user.click(within(dialog).getByRole("button", { name: "Inativar" }));

    await screen.findByText("Consultório C01 (Consultório 01) inativado.");
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "PATCH",
        url: `/api/v1/admin/rooms/${ROOM_ID}`,
        body: { isActive: false },
      }),
    ]);
  });

  it("offers to deactivate a room the server refuses to delete because of its history", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<RoomsSection />);

    await openRowMenu(user, "Mais ações para o consultório Consultório 01");
    await user.click(screen.getByRole("menuitem", { name: "Excluir" }));
    const dialog = screen.getByRole("dialog", { name: "Excluir consultório" });
    await user.click(within(dialog).getByRole("button", { name: "Excluir permanentemente" }));

    expect(await within(dialog).findByText("Há histórico vinculado")).toBeDefined();
    await user.click(within(dialog).getByRole("button", { name: "Inativar em vez de excluir" }));

    await screen.findByText("Consultório C01 (Consultório 01) inativado.");
    expect(mutations.map((request) => request.method)).toEqual(["DELETE", "PATCH"]);
  });
});
