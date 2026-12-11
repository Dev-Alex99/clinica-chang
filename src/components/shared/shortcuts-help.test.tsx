import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "@/lib/client/shortcuts/shortcut-map";
import { ShortcutsHelp } from "./shortcuts-help";

describe("ShortcutsHelp", () => {
  it("opens with ? and lists every shortcut of the map", async () => {
    const user = userEvent.setup();
    render(<ShortcutsHelp />);

    await user.keyboard("?");

    const dialog = screen.getByRole("dialog", { name: "Atalhos do teclado" });
    const rows = within(dialog).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(SHORTCUTS.length);
    for (const shortcut of SHORTCUTS) {
      within(dialog).getByRole("row", { name: new RegExp(`${shortcut.description}`) });
    }
    within(dialog).getByRole("row", { name: /Alt\+C Chamar o próximo paciente Início/ });
    within(dialog).getByRole("row", { name: /Ctrl\+K Buscar paciente Em qualquer tela/ });
  });

  it("lets the doctor type ? in a text field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <ShortcutsHelp />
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
        <ShortcutsHelp />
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
