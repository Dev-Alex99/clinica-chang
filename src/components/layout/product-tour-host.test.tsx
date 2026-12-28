import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseClinicId } from "@/db/clinic-id";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { AppShell } from "./app-shell";
import { productTourSteps } from "./product-tour-steps";

const navigation = vi.hoisted(() => ({ pathname: "/atendimento", push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => navigation.pathname,
}));

const CLINIC = {
  clinicId: parseClinicId("0193a1b2-0000-7000-8000-0000000000c1"),
  displayName: "Clínica Aurora",
  canSwitchClinic: false,
  voiceDictationEnabled: false,
};

const DOCTOR: AuthActor = {
  userId: "0193a1b2-0000-7000-8000-000000000001",
  roles: ["DOCTOR"],
  professionalId: "0193a1b2-0000-7000-8000-000000000002",
  councilType: "CRM",
  councilNumber: "12345",
};

interface TourServer {
  shouldOffer: boolean;
  readonly puts: unknown[];
}

function stubServer(server: TourServer): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/v1/product-tour") {
        if (init?.method === "PUT") {
          server.puts.push(JSON.parse(String(init.body)));
          server.shouldOffer = false;
        }
        return Response.json({
          data: {
            shouldOffer: server.shouldOffer,
            outcome: null,
            version: 1,
            platformName: "CuraDesk",
          },
        });
      }
      if (path === "/api/v1/inbox/count") {
        return Response.json({ data: { total: 0, counts: {} } });
      }
      return Response.json({ data: [] });
    }),
  );
}

function renderShell(actor: AuthActor = DOCTOR) {
  return render(
    <AppShell actor={actor} accountName="Ana Souza" clinic={CLINIC}>
      <p>Conteúdo</p>
    </AppShell>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  navigation.pathname = "/atendimento";
  navigation.push.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("first-run tour in the app shell (spec 07, ticket 03)", () => {
  it("offers the tour on the first page, and skipping it saves the outcome and hides it", async () => {
    const server: TourServer = { shouldOffer: true, puts: [] };
    stubServer(server);
    const user = userEvent.setup();
    renderShell();

    const offer = await screen.findByRole("complementary", { name: "Conhecer o CuraDesk" });
    expect(within(offer).getByText(/Um passeio de 8 passos/)).not.toBeNull();
    // Offered, not forced: the page keeps the focus and nothing is modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    await expectNoSeriousAxeViolations(document.body);

    await user.click(within(offer).getByRole("button", { name: "Pular tour" }));

    expect(screen.queryByRole("complementary", { name: "Conhecer o CuraDesk" })).toBeNull();
    expect(server.puts).toEqual([{ outcome: "DISMISSED" }]);
    // The offer is gone with the button: the focus goes to the page, never to <body>.
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("tells how long the tour takes from its number of steps", async () => {
    stubServer({ shouldOffer: true, puts: [] });
    renderShell({ ...DOCTOR, roles: ["ADMIN", "DOCTOR"] });

    const offer = await screen.findByRole("complementary", { name: "Conhecer o CuraDesk" });
    expect(within(offer).getByText(/Um passeio de 13 passos/).textContent).toContain(
      "Leva cerca de 2 minutos.",
    );
  });

  it("keeps the tour's name when it resumes on another page, before the server answers", async () => {
    // The step that opened this page left the tour here, with the name it was showing.
    window.sessionStorage.setItem(
      `curadesk:product-tour:${DOCTOR.userId}:${CLINIC.clinicId}`,
      JSON.stringify({ step: 2, arrivedFor: 2, platformName: "CuraDesk" }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined)),
    );
    renderShell();

    const dialog = await screen.findByRole("dialog", { name: "O atendimento" });
    expect(within(dialog).getByText(/Conhecer o CuraDesk/)).not.toBeNull();
  });

  it("does not offer the tour once the server has its outcome", async () => {
    stubServer({ shouldOffer: false, puts: [] });
    renderShell();

    await screen.findByRole("banner");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("complementary", { name: "Conhecer o CuraDesk" })).toBeNull();
  });

  it("offers it only on the landing page, never over another screen", async () => {
    stubServer({ shouldOffer: true, puts: [] });
    navigation.pathname = "/atendimento/0193a1b2-0000-7000-8000-0000000000e1";
    renderShell();

    await screen.findByRole("banner");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("complementary", { name: "Conhecer o CuraDesk" })).toBeNull();
  });

  it("for a step on another page, opens that page first and resumes from it", async () => {
    stubServer({ shouldOffer: false, puts: [] });
    navigation.pathname = "/pacientes";
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole("button", { name: "Conta de Ana Souza" }));
    await user.click(screen.getByRole("button", { name: "Rever o tour" }));
    // jsdom lays nothing out, so the Início entry is not "on screen": the tour goes on to the
    // next step, whose button lives on Início.
    await vi.waitFor(
      () => {
        expect(navigation.push).toHaveBeenCalledWith("/atendimento");
      },
      { timeout: 4000 },
    );
    expect(
      JSON.parse(
        window.sessionStorage.getItem(
          `curadesk:product-tour:${DOCTOR.userId}:${CLINIC.clinicId}`,
        ) ?? "null",
      ),
    ).toEqual({ step: 1, arrivedFor: 1, platformName: "CuraDesk" });
  });

  it("reopens the tour from Rever o tour in the account menu, and skipping it saves the outcome", async () => {
    const server: TourServer = { shouldOffer: false, puts: [] };
    stubServer(server);
    const user = userEvent.setup();
    renderShell({ ...DOCTOR, roles: ["DOCTOR"] });

    await user.click(screen.getByRole("button", { name: "Conta de Ana Souza" }));
    await user.click(screen.getByRole("button", { name: "Rever o tour" }));

    // Without layout the targeted steps are skipped; the sketched ones are shown.
    const dialog = await screen.findByRole("dialog", { name: "O atendimento" }, { timeout: 4000 });
    expect(within(dialog).getByText("3 de 8")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Próximo" }));
    await screen.findByRole("dialog", { name: "Receita e documentos" });
    await user.click(screen.getByRole("button", { name: "Pular tour" }));

    await vi.waitFor(() => {
      expect(server.puts).toEqual([{ outcome: "DISMISSED" }]);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("productTourSteps", () => {
  const ids = (roles: readonly Role[]) => productTourSteps(roles).map((step) => step.id);

  it("gives each profile 5 to 8 steps", () => {
    for (const role of ["DOCTOR", "PSYCHOLOGIST", "SECRETARY", "ADMIN"] as const) {
      const count = productTourSteps([role]).length;
      expect(count, role).toBeGreaterThanOrEqual(5);
      expect(count, role).toBeLessThanOrEqual(8);
    }
  });

  it("walks a doctor through Início, the encounter, Meus pacientes, Modelos and search", () => {
    expect(ids(["DOCTOR"])).toEqual([
      "home",
      "call-next",
      "soap",
      "documents",
      "sign",
      "my-patients",
      "templates",
      "patient-search",
    ]);
  });

  it("says a step is in the menu ☰ when it falls back to the Menu button", () => {
    const menuSteps = productTourSteps(["DOCTOR", "SECRETARY", "ADMIN"]).filter((step) =>
      step.targets?.includes('[data-tour="menu"]'),
    );
    expect(menuSteps.map((step) => step.id)).toEqual([
      "home",
      "my-patients",
      "templates",
      // The reception's sections live in the app bar only (09/03).
      "waiting-room",
      "agenda",
      "registration",
      "cash-desk",
      "administration",
    ]);
    for (const step of menuSteps) {
      expect(step.targetNotes?.['[data-tour="menu"]'], step.id).toBe("Acesse no menu ☰.");
    }
  });

  it("points the reception's sections at their bar entries by page, never at Meus pacientes", () => {
    const steps = productTourSteps(["DOCTOR", "SECRETARY"]);
    const firstTarget = (id: string) => steps.find((step) => step.id === id)?.targets?.[0];
    expect(firstTarget("waiting-room")).toBe('[data-nav-label][href="/recepcao"]');
    expect(firstTarget("agenda")).toBe('[data-nav-label][href="/recepcao/agenda"]');
    expect(firstTarget("registration")).toBe('[data-nav-label][href="/recepcao/pacientes"]');
  });

  it("writes the shortcuts as the app does: Alt+C and Ctrl+K", () => {
    const bodies = productTourSteps(["DOCTOR"]).map((step) => step.body);
    expect(bodies.some((body) => body.includes("Atalho: Alt+C."))).toBe(true);
    expect(bodies.some((body) => body.includes("Atalho: Ctrl+K."))).toBe(true);
  });

  it("combines the profiles of an account, each shared step once and search last", () => {
    expect(ids(["ADMIN", "DOCTOR"])).toEqual([
      "home",
      "call-next",
      "soap",
      "documents",
      "sign",
      "my-patients",
      "templates",
      "administration",
      "team",
      "clinic",
      "rooms",
      "audit",
      "patient-search",
    ]);
  });
});
