import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamSection } from "./team-section";

const ROOM_ID = "0193a1b2-0000-7000-8000-0000000000b1";
const DOCTOR_ID = "0193a1b2-0000-7000-8000-0000000000c1";

const DOCTOR = {
  id: DOCTOR_ID,
  email: "maria@clinica.com.br",
  fullName: "Maria Souza",
  isActive: true,
  lastLoginAt: null,
  mfaEnabled: true,
  roles: ["DOCTOR"],
  professional: {
    id: "0193a1b2-0000-7000-8000-0000000000d1",
    councilType: "CRM",
    councilNumber: "12345",
    councilUf: "BA",
    rqe: "9876",
    signatureTitle: "Médica",
    defaultRoomId: ROOM_ID,
    specialtyIds: [],
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/** The team (one doctor), the catalog (one room), no invitations; mutations are recorded. */
function fakeAdminApi(options: { readonly patchDelayMs?: number } = {}): CapturedRequest[] {
  const mutations: CapturedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        mutations.push({ method, url, body: JSON.parse(String(init?.body)) });
      }
      if (method === "POST" && url === "/api/v1/admin/users") {
        return jsonResponse(
          {
            message: "Convite criado.",
            invitation: {
              email: "joana@clinica.com.br",
              code: "ABCD-1234",
              expiresAt: "2026-12-13T12:00:00.000Z",
            },
          },
          201,
        );
      }
      if (method === "PATCH" && url === `/api/v1/admin/users/${DOCTOR_ID}`) {
        await new Promise((resolve) => setTimeout(resolve, options.patchDelayMs ?? 0));
        return jsonResponse({ user: { ...DOCTOR, isActive: false } });
      }
      if (url === "/api/v1/admin/users") return jsonResponse({ users: [DOCTOR] });
      if (url === "/api/v1/admin/invitations") return jsonResponse({ invitations: [] });
      if (url === "/api/v1/admin/overview") {
        return jsonResponse({
          data: {
            specialties: [],
            rooms: [
              {
                id: ROOM_ID,
                code: "C01",
                namePt: "Consultório 01",
                roomType: "GENERAL",
                isActive: true,
              },
            ],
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

describe("TeamSection", () => {
  it("shows each member's council registry and default room in the team table", async () => {
    fakeAdminApi();
    render(<TeamSection />);

    const row = (await screen.findByRole("rowheader", { name: /Maria Souza/ })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row ?? document.body);
    expect(cells.getByText("CRM 12345-BA")).toBeDefined();
    expect(cells.getByText("RQE 9876")).toBeDefined();
    expect(await cells.findByText("C01 · Consultório 01")).toBeDefined();
  });

  it("keeps Editar on the row and the credential and destructive actions in its menu", async () => {
    fakeAdminApi();
    const user = userEvent.setup();
    render(<TeamSection />);

    expect(await screen.findByRole("button", { name: "Editar usuário Maria Souza" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^(Desativar|Excluir|Redefinir)/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Mais ações para Maria Souza" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Redefinir senha",
      "Redefinir verificação em duas etapas",
      "Desativar",
      "Excluir",
    ]);
  });

  it("deactivates a member once, after confirmation, however often the button is pressed", async () => {
    const mutations = fakeAdminApi({ patchDelayMs: 50 });
    const user = userEvent.setup();
    render(<TeamSection />);

    await user.click(await screen.findByRole("button", { name: "Mais ações para Maria Souza" }));
    await user.click(screen.getByRole("menuitem", { name: "Desativar" }));
    expect(mutations).toEqual([]);

    const dialog = screen.getByRole("dialog", { name: "Desativar Maria Souza?" });
    const confirm = within(dialog).getByRole("button", { name: "Desativar" });
    await user.click(confirm);
    await user.click(confirm);

    await screen.findByText("Usuário Maria Souza desativado.");
    expect(mutations).toEqual([
      { method: "PATCH", url: `/api/v1/admin/users/${DOCTOR_ID}`, body: { isActive: false } },
    ]);
  });

  it("asks a new member's e-mail, not a username, and sends it as the identifier", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<TeamSection />);

    await user.click(await screen.findByRole("button", { name: "Novo usuário" }));
    const dialog = screen.getByRole("dialog", { name: "Novo usuário" });
    expect(within(dialog).queryByText(/Usuário ou E-mail/i)).toBeNull();
    const email = within(dialog).getByRole("textbox", { name: "E-mail" });
    expect(email.getAttribute("placeholder")).toBe("seu.email@clinica.com.br");
    expect(dialog.innerHTML).not.toContain("clinicachang");

    await user.type(within(dialog).getByRole("textbox", { name: "Nome completo" }), "Joana Lima");
    await user.type(email, "joana@clinica.com.br");
    await user.type(within(dialog).getByLabelText(/Senha inicial/), "SenhaForte!2026");
    await user.click(within(dialog).getByRole("button", { name: "Cadastrar usuário" }));

    expect(await screen.findByText(/Código para joana@clinica.com.br: ABCD-1234/)).toBeDefined();
    expect(mutations).toEqual([
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ identifier: "joana@clinica.com.br", roles: ["SECRETARY"] }),
      }),
    ]);
  });

  it("says in pt-BR, next to the field, that `nao-email` is not an e-mail, and sends nothing", async () => {
    const mutations = fakeAdminApi();
    const user = userEvent.setup();
    render(<TeamSection />);

    await user.click(await screen.findByRole("button", { name: "Novo usuário" }));
    const dialog = screen.getByRole("dialog", { name: "Novo usuário" });
    await user.type(within(dialog).getByRole("textbox", { name: "Nome completo" }), "Joana Lima");
    const email = within(dialog).getByRole("textbox", { name: "E-mail" });
    await user.type(email, "nao-email");
    await user.type(within(dialog).getByLabelText(/Senha inicial/), "SenhaForte!2026");
    await user.click(within(dialog).getByRole("button", { name: "Cadastrar usuário" }));

    await vi.waitFor(() => expect(document.activeElement).toBe(email));
    expect(email.getAttribute("aria-invalid")).toBe("true");
    const describedBy = (email.getAttribute("aria-describedby") ?? "").split(" ");
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(
      "Informe um e-mail válido (ex.: nome@clinica.com.br).",
    );
    expect(mutations).toEqual([]);
  });
});
