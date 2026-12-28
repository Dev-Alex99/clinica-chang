import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VoiceDictationButton } from "@/components/atendimento/clinical/voice-dictation-button";
import { parseClinicId } from "@/db/clinic-id";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { ShellClinic } from "@/lib/client/clinic-context";
import { registerUnsavedWork } from "@/lib/client/unsaved-changes";
import { AppShell } from "./app-shell";

const navigation = vi.hoisted(() => ({ pathname: "/atendimento" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => navigation.pathname,
}));

const CLINIC: ShellClinic = {
  clinicId: parseClinicId("0193a1b2-0000-7000-8000-0000000000c1"),
  displayName: "Clínica Aurora",
  canSwitchClinic: false,
  voiceDictationEnabled: false,
};

function actorWith(roles: readonly Role[]): AuthActor {
  const isClinician = roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST");
  return {
    userId: "0193a1b2-0000-7000-8000-000000000001",
    roles,
    professionalId: isClinician ? "0193a1b2-0000-7000-8000-000000000002" : null,
    councilType: roles.includes("PSYCHOLOGIST") ? "CRP" : isClinician ? "CRM" : null,
    councilNumber: isClinician ? "12345" : null,
  };
}

function renderShell(roles: readonly Role[], pathname = "/atendimento") {
  navigation.pathname = pathname;
  return render(
    <AppShell actor={actorWith(roles)} accountName="Ana Souza" clinic={CLINIC}>
      <p>Conteúdo</p>
    </AppShell>,
  );
}

function mainNavigation(): HTMLElement {
  return screen.getByRole("navigation", { name: "Principal" });
}

/** The entries of a navigation, links and buttons, in order. */
function entriesOf(nav: HTMLElement): string[] {
  return within(nav)
    .queryAllByRole("listitem")
    .map((item) => item.querySelector("[data-nav-label]")?.getAttribute("data-nav-label"))
    .filter((label): label is string => label !== undefined && label !== null);
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/v1/inbox/count") {
        return Response.json({ data: { total: 0, counts: {} } });
      }
      if (path === "/api/auth/mfa") {
        return Response.json({
          status: { enabled: true, required: false, recoveryCodesRemaining: 8 },
        });
      }
      return Response.json({ data: [] });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AppShell navigation by role (spec 05, D3)", () => {
  it.each([
    [["SECRETARY"], ["Recepção", "Agenda", "Pacientes", "Caixa"]],
    [["DOCTOR"], ["Início", "Pacientes", "Modelos"]],
    [["PSYCHOLOGIST"], ["Início", "Pacientes", "Modelos"]],
    [["ADMIN"], ["Administração"]],
    [
      ["ADMIN", "DOCTOR"],
      [
        "Início",
        "Pacientes",
        "Modelos",
        "Recepção",
        "Agenda",
        "Cadastro",
        "Caixa",
        "Administração",
      ],
    ],
    [
      ["ADMIN", "SECRETARY"],
      ["Recepção", "Agenda", "Pacientes", "Caixa", "Administração"],
    ],
  ] as const)("shows %j the entries %j", (roles, expected) => {
    renderShell(roles);

    expect(entriesOf(mainNavigation())).toEqual(expected);
  });

  it("marks only the current route with aria-current", () => {
    renderShell(["ADMIN", "DOCTOR"], "/financeiro");

    const nav = mainNavigation();
    expect(within(nav).getByRole("link", { name: "Caixa" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const current = nav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
  });

  it("tells Modelos from Início under /atendimento", () => {
    renderShell(["DOCTOR"], "/atendimento/modelos");

    const nav = mainNavigation();
    expect(within(nav).getByRole("link", { name: "Modelos" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(
      within(nav)
        .getByRole("link", { name: /Início/ })
        .hasAttribute("aria-current"),
    ).toBe(false);
  });

  it.each([[["DOCTOR"]], [["PSYCHOLOGIST"]], [["ADMIN", "DOCTOR"]]] as const)(
    "links the Pacientes entry of %j to Meus pacientes, current there",
    (roles) => {
      renderShell(roles, "/pacientes");

      const entry = within(mainNavigation()).getByRole("link", { name: "Pacientes" });
      expect(entry.getAttribute("href")).toBe("/pacientes");
      expect(entry.getAttribute("aria-current")).toBe("page");
      expect(within(mainNavigation()).queryByRole("button", { name: "Pacientes" })).toBeNull();
    },
  );

  it("has a visible Buscar paciente button with the Ctrl K hint, and Ctrl+K opens the search", async () => {
    const user = userEvent.setup();
    renderShell(["SECRETARY"], "/recepcao");

    const button = screen.getByRole("button", { name: /Buscar paciente/ });
    expect(button.textContent).toContain("Ctrl K");
    await user.keyboard("{Control>}k{/Control}");

    expect(await screen.findByRole("dialog", { name: "Buscar paciente" })).toBeDefined();
  });

  it("shows the psychologist no reception or administration entry, in the bar or the drawer", async () => {
    const user = userEvent.setup();
    renderShell(["PSYCHOLOGIST"]);
    await user.click(screen.getByRole("button", { name: "Menu" }));

    for (const name of ["Recepção", "Agenda", "Caixa", "Administração", "Painel TV"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });
});

describe("AppShell navigation drawer", () => {
  it("is a modal dialog with the role's navigation, closed by Escape with the focus back on Menu", async () => {
    const user = userEvent.setup();
    renderShell(["ADMIN", "DOCTOR"]);
    const menuButton = screen.getByRole("button", { name: "Menu" });

    await user.click(menuButton);

    const drawer = screen.getByRole("dialog", { name: "Navegação" });
    expect(menuButton.getAttribute("aria-expanded")).toBe("true");
    const groups = within(drawer).getAllByRole("navigation");
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual([
      "Atendimento",
      "Clínica",
    ]);
    expect(within(drawer).getByRole("link", { name: "Caixa" })).toBeDefined();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Navegação" })).toBeNull();
    expect(menuButton.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menuButton);
  });
});

describe("AppShell account menu", () => {
  async function openAccountMenu(roles: readonly Role[] = ["ADMIN", "DOCTOR"]) {
    const user = userEvent.setup();
    renderShell(roles);
    await user.click(screen.getByRole("button", { name: "Conta de Ana Souza" }));
    return { user, menu: screen.getByRole("region", { name: "Conta" }) };
  }

  it("shows who is signed in, the council, the roles in words and the active clinic", async () => {
    const { menu } = await openAccountMenu();

    expect(menu.textContent).toContain("Ana Souza");
    expect(menu.textContent).toContain("CRM 12345");
    expect(menu.textContent).toContain("Médico(a) · Administração");
    expect(menu.textContent).toContain("Clínica Aurora");
    expect(
      within(menu)
        .getByRole("link", { name: "Trocar clínica ou usar convite" })
        .getAttribute("href"),
    ).toBe("/selecionar-clinica");
  });

  it.each([
    ["Alterar senha", "Alterar senha"],
    ["Verificação em duas etapas", "Verificação em duas etapas"],
    ["Atalhos do teclado", "Atalhos do teclado"],
  ])("opens the %s dialog", async (item, dialogName) => {
    const { user, menu } = await openAccountMenu();

    await user.click(within(menu).getByRole("button", { name: item }));

    expect(await screen.findByRole("dialog", { name: dialogName })).toBeDefined();
  });

  it("locks the screen", async () => {
    const { user, menu } = await openAccountMenu();

    await user.click(within(menu).getByRole("button", { name: "Bloquear tela" }));

    expect(await screen.findByText("Tela bloqueada por segurança")).toBeDefined();
  });

  it("offers Sair", async () => {
    const { menu } = await openAccountMenu(["SECRETARY"]);

    expect(within(menu).getByRole("button", { name: "Sair" })).toBeDefined();
  });

  it("asks in the app before signing out over work it cannot save, and stays on Cancel", async () => {
    const unregister = registerUnsavedWork({
      hasUnsaved: () => true,
      canFlush: () => false,
      flush: () => Promise.resolve(false),
    });
    try {
      const { user, menu } = await openAccountMenu(["DOCTOR"]);

      await user.click(within(menu).getByRole("button", { name: "Sair" }));

      const question = await screen.findByRole("dialog", { name: "Sair da conta?" });
      expect(document.activeElement).toBe(
        within(question).getByRole("button", { name: "Continuar na página" }),
      );
      await user.click(within(question).getByRole("button", { name: "Continuar na página" }));
      expect(screen.queryByRole("dialog", { name: "Sair da conta?" })).toBeNull();
      expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("logout"))).toBe(
        false,
      );
    } finally {
      unregister();
    }
  });

  it("no longer shows role pills or the Painel TV button in the bar", () => {
    renderShell(["ADMIN", "SECRETARY"], "/recepcao");

    const banner = screen.getByRole("banner");
    expect(within(banner).queryByRole("button", { name: /Painel TV/ })).toBeNull();
    expect(within(banner).queryByRole("link", { name: /Convites/ })).toBeNull();
  });
});

describe("AppShell header height", () => {
  it("publishes the header height as --app-header-h", () => {
    renderShell(["DOCTOR"]);

    expect(document.documentElement.style.getPropertyValue("--app-header-h")).toMatch(/px$/);
  });
});

describe("AppShell inbox badge", () => {
  it("does not poll the inbox count while the tab is hidden", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    renderShell(["DOCTOR"]);
    const fetchMock = vi.mocked(fetch);
    const countCalls = (): number =>
      fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/v1/inbox/count"))
        .length;
    const before = countCalls();

    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000);
    });

    expect(countCalls()).toBe(before);
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(countCalls()).toBe(before + 1);
  });
});

describe("AppShell per-clinic voice dictation feature flag", () => {
  class FakeSpeechRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    onresult = null;
    onerror = null;
    onend = null;
    start() {}
    stop() {}
    abort() {}
  }

  afterEach(() => {
    Reflect.deleteProperty(window, "SpeechRecognition");
  });

  it("hides VoiceDictationButton when the clinic has voice dictation off, and shows it when enabled", () => {
    Reflect.set(window, "SpeechRecognition", FakeSpeechRecognition);

    const { rerender } = render(
      <AppShell actor={actorWith(["DOCTOR"])} accountName="Ana Souza" clinic={CLINIC}>
        <VoiceDictationButton onTranscript={() => {}} />
      </AppShell>,
    );
    expect(screen.queryByRole("button", { name: "Ditar por voz" })).toBeNull();

    rerender(
      <AppShell
        actor={actorWith(["DOCTOR"])}
        accountName="Ana Souza"
        clinic={{ ...CLINIC, voiceDictationEnabled: true }}
      >
        <VoiceDictationButton onTranscript={() => {}} />
      </AppShell>,
    );
    expect(screen.getByRole("button", { name: "Ditar por voz" })).toBeDefined();
  });

  it("defaults voice dictation to disabled outside AppShell", () => {
    Reflect.set(window, "SpeechRecognition", FakeSpeechRecognition);

    render(<VoiceDictationButton onTranscript={() => {}} />);
    expect(screen.queryByRole("button", { name: "Ditar por voz" })).toBeNull();
  });
});
