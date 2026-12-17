import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  RECORD_ID,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";
import type { EncounterWorkspaceData } from "./clinical/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const SIGN_URL = `/api/v1/clinical-records/${RECORD_ID}/sign`;

/** The version the save answers with: the signature must pin it (ticket fiabilidad/02). */
const SAVED_AT = "2026-12-10T12:20:00.000Z";

/** Serves the draft and accepts its save and signature; returns the POSTs sent (URL and body). */
function fakeApi(): { readonly url: string; readonly body: unknown }[] {
  const posts: { readonly url: string; readonly body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) {
        return jsonResponse({ data: [serverDraftRecord()] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        return jsonResponse({ data: { ...serverDraftRecord(), updatedAt: SAVED_AT } });
      }
      if (init?.method === "POST") {
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
        posts.push({ url, body });
      }
      if (url === SIGN_URL) {
        return jsonResponse({
          data: { ...serverDraftRecord(), status: "SIGNED", signedAt: "2026-12-10T12:30:00.000Z" },
        });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return posts;
}

/** The patient's sticky bar: the `<header>` that holds the patient's name (h1). */
function patientBar(): HTMLElement {
  const bar = screen.getByRole("heading", { level: 1 }).closest("header");
  if (bar === null) throw new Error("The patient's name is not inside a header.");
  return bar;
}

/** The header's buttons drawn as the one primary action (jade fill), by accessible name. */
function primaryActions(): string[] {
  return within(patientBar())
    .getAllByRole("button")
    .filter((button) => button.className.split(/\s+/).includes("bg-primary-600"))
    .map((button) => button.textContent ?? "");
}

async function openWorkspace(data: EncounterWorkspaceData = encounter) {
  const user = userEvent.setup();
  renderInClinic(<ClinicalEncounterWorkspace encounter={data} />);
  await screen.findByRole("textbox", { name: "S — Subjetivo" });
  return user;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the workspace header's actions (spec 05, D5)", () => {
  it("shows one primary action in an encounter in progress: Assinar e finalizar…", async () => {
    fakeApi();
    await openWorkspace();
    const header = patientBar();

    expect(primaryActions()).toEqual(["Assinar e finalizar…"]);
    const primary = within(header).getByRole("button", { name: "Assinar e finalizar…" });
    expect(primary.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+Enter");
    within(header).getByRole("button", { name: "Salvar rascunho" });
    expect(within(header).queryByRole("button", { name: /chamar próximo/ })).toBeNull();
    expect(within(header).queryByRole("button", { name: "Assinar prontuário" })).toBeNull();
    const secondary = within(header).getByRole("group", { name: "Retorno e encaminhamento" });
    within(secondary).getByRole("button", { name: "Agendar retorno" });
  });

  it("makes Iniciar atendimento the one primary action before the encounter starts", async () => {
    fakeApi();
    await openWorkspace({ ...encounter, status: "CALLED" });

    expect(primaryActions()).toEqual(["Iniciar atendimento"]);
    within(patientBar()).getByRole("button", { name: "Assinar prontuário" });
  });

  it("offers calling the next patient and signing only in the close dialog", async () => {
    const posts = fakeApi();
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", { name: "Assinar e finalizar" });
    const callNext = within(dialog).getByRole("checkbox", { name: "Chamar o próximo paciente" });
    expect(callNext).toHaveProperty("checked", true);
    within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" });
    await user.click(callNext);
    within(dialog).getByRole("button", { name: "Assinar e finalizar" });

    await user.click(within(dialog).getByRole("button", { name: "Só assinar" }));

    await screen.findByText(
      "Prontuário assinado com sucesso. Alterações futuras podem ser registradas como adendo.",
    );
    expect(posts).toEqual([{ url: SIGN_URL, body: { expectedUpdatedAt: SAVED_AT } }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
