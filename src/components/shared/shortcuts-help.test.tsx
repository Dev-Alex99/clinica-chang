import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";
import { ShortcutsHelp } from "./shortcuts-help";

function Help() {
  const [isOpen, setIsOpen] = useState(false);
  return <ShortcutsHelp isOpen={isOpen} onOpenChange={setIsOpen} />;
}

function HomeScreen() {
  useShortcuts("GLOBAL", { patientSearch: () => undefined });
  useShortcuts("HOME", { callNext: () => undefined });
  return null;
}

function PsychologyScreen() {
  useShortcuts("WORKSPACE", { saveDraft: () => undefined });
  return null;
}

async function openHelpRows(): Promise<string[]> {
  await userEvent.setup().keyboard("?");
  const dialog = await screen.findByRole("dialog", { name: "Atalhos do teclado" });
  return within(dialog)
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");
}

describe("ShortcutsHelp", () => {
  it("opens with ? and lists the shortcuts the screen binds, with where they work", async () => {
    render(
      <>
        <Help />
        <HomeScreen />
      </>,
    );

    expect(await openHelpRows()).toEqual([
      "?Mostrar os atalhos do tecladoEm qualquer tela",
      "Ctrl+KBuscar pacienteEm qualquer tela",
      "Alt+CChamar o próximo pacienteInício",
    ]);
  });

  it("leaves out the clinical workspace shortcuts on a screen that does not bind them (backlog 4)", async () => {
    render(
      <>
        <Help />
        <PsychologyScreen />
      </>,
    );

    expect(await openHelpRows()).toEqual([
      "?Mostrar os atalhos do tecladoEm qualquer tela",
      "Ctrl+SSalvar rascunhoAtendimento",
    ]);
  });

  it("lets the doctor type ? in a text field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Help />
        <textarea aria-label="P — Plano Terapêutico" />
      </>,
    );

    await user.type(screen.getByRole("textbox", { name: "P — Plano Terapêutico" }), "Retorno?");

    expect(screen.queryByRole("dialog", { name: "Atalhos do teclado" })).toBeNull();
  });

  it("stays closed while another dialog is open", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Help />
        <dialog open aria-label="Agendar Retorno">
          <button type="button">Fechar</button>
        </dialog>
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Fechar" }));
    await user.keyboard("?");

    expect(screen.queryByRole("dialog", { name: "Atalhos do teclado" })).toBeNull();
  });
});
