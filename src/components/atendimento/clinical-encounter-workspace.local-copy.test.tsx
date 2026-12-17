import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  localDrafts,
  rememberLocalDraftOwner,
  wipeLocalDrafts,
} from "@/lib/client/local-draft/local-drafts";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const DOCTOR = { userId: "user-doctor", clinicId: "clinic-a" };
const UNSAVED = " — piora ao esforço";
const BANNER = "Texto não salvo encontrado neste computador";

interface FakeServer {
  /** The prontuário `GET` answers with. */
  record: Omit<ReturnType<typeof serverDraftRecord>, "status" | "signedAt"> & {
    readonly status: string;
    readonly signedAt: string | null;
  };
  /** Whether the network is down: every request fails as `fetch` does offline. */
  offline: boolean;
  readonly patches: unknown[];
}

function fakeServer(): FakeServer {
  const server: FakeServer = { record: serverDraftRecord(), offline: false, patches: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      if (server.offline) {
        throw new TypeError("Failed to fetch");
      }
      const url = String(input);
      if (url === RECORD_URL) {
        return jsonResponse({ data: [server.record] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
        server.patches.push(body);
        server.record = { ...server.record, updatedAt: new Date().toISOString() };
        return jsonResponse({ data: server.record });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return server;
}

/**
 * Waits until the screen's pending local-copy reads and writes are done: the vault runs a tab's
 * operations one at a time, in order, so this read settles after them.
 */
async function localCopySettled(): Promise<void> {
  await act(() => localDrafts.read(DOCTOR, "settled"));
}

function openWorkspace() {
  return renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
}

/** Types in S and saves while the network is down, then closes the screen. */
async function writeOfflineAndLeave(server: FakeServer): Promise<void> {
  const user = userEvent.setup();
  const view = openWorkspace();
  const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });
  server.offline = true;
  await user.type(subjective, UNSAVED);
  await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
  await screen.findAllByText("Erro de comunicação ao salvar o rascunho do prontuário.");
  view.unmount();
  await localCopySettled();
  server.offline = false;
}

beforeEach(() => {
  rememberLocalDraftOwner(DOCTOR);
});

afterEach(async () => {
  await wipeLocalDrafts();
  vi.unstubAllGlobals();
});

describe("the encrypted local copy of an unsaved draft (ticket fiabilidad/01)", () => {
  it("offers the text the server never got when the encounter is opened again", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    rememberLocalDraftOwner(DOCTOR);

    const user = userEvent.setup();
    openWorkspace();
    const banner = await screen.findByRole("region", { name: BANNER });
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });
    expect(subjective).toHaveProperty("value", "Dor torácica há dois dias");

    await user.click(within(banner).getByRole("button", { name: "Recuperar texto não salvo" }));

    expect(subjective).toHaveProperty("value", `Dor torácica há dois dias${UNSAVED}`);
    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
    // The restored text is saved like any edit, and then the local copy is gone.
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(server.patches.at(-1)).toMatchObject({
      subjective: `Dor torácica há dois dias${UNSAVED}`,
    });
  });

  it("forgets the copy once the restored text is saved", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    rememberLocalDraftOwner(DOCTOR);
    const user = userEvent.setup();
    const view = openWorkspace();
    const banner = await screen.findByRole("region", { name: BANNER });
    await user.click(within(banner).getByRole("button", { name: "Recuperar texto não salvo" }));
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    view.unmount();

    await localCopySettled();
    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();

    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });

  it("warns before restoring over a version saved elsewhere after the copy", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    server.record = {
      ...server.record,
      subjective: "Texto de outra aba",
      updatedAt: "2099-01-01T00:00:00.000Z",
    };
    rememberLocalDraftOwner(DOCTOR);

    openWorkspace();
    const banner = await screen.findByRole("region", { name: BANNER });

    within(banner).getByText(/foi alterado depois desta cópia/);
    expect(screen.getByRole("textbox", { name: "S — Subjetivo" })).toHaveProperty(
      "value",
      "Texto de outra aba",
    );
  });

  it("drops the copy when the user discards it", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    rememberLocalDraftOwner(DOCTOR);
    const user = userEvent.setup();
    const view = openWorkspace();
    const banner = await screen.findByRole("region", { name: BANNER });

    await user.click(within(banner).getByRole("button", { name: "Descartar" }));
    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
    view.unmount();

    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();
    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });

  it("never shows one user's copy to another user of the same computer", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    rememberLocalDraftOwner({ userId: "user-other-doctor", clinicId: "clinic-a" });

    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();

    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });

  it("keeps nothing on this computer once the user signs out", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    await wipeLocalDrafts();
    rememberLocalDraftOwner(DOCTOR);

    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();

    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });

  it("drops the copy of a prontuário signed since", async () => {
    const server = fakeServer();
    await writeOfflineAndLeave(server);
    server.record = { ...server.record, status: "SIGNED", signedAt: "2026-12-10T13:00:00.000Z" };
    rememberLocalDraftOwner(DOCTOR);
    const view = openWorkspace();
    await screen.findByText("Prontuário Assinado");
    await localCopySettled();
    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
    view.unmount();

    server.record = serverDraftRecord();
    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();
    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });

  it("keeps no copy of a draft the server saved", async () => {
    fakeServer();
    const user = userEvent.setup();
    const view = openWorkspace();
    await user.type(await screen.findByRole("textbox", { name: "S — Subjetivo" }), UNSAVED);
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    view.unmount();
    await localCopySettled();

    openWorkspace();
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await localCopySettled();

    expect(screen.queryByRole("region", { name: BANNER })).toBeNull();
  });
});
