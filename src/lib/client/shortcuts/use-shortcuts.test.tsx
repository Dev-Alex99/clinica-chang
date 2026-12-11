import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useShortcuts } from "./use-shortcuts";

function Workspace({
  onSave,
  onFocusPlan,
}: {
  readonly onSave: () => void;
  readonly onFocusPlan: () => void;
}) {
  useShortcuts("WORKSPACE", { saveDraft: onSave, focusPlan: onFocusPlan });
  return <textarea aria-label="S — Subjetivo" />;
}

describe("useShortcuts", () => {
  it("fires a workspace shortcut from inside a text field", async () => {
    const onSave = vi.fn<() => void>();
    const user = userEvent.setup();
    render(<Workspace onSave={onSave} onFocusPlan={() => undefined} />);

    await user.click(screen.getByRole("textbox", { name: "S — Subjetivo" }));
    await user.keyboard("{Control>}s{/Control}");

    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("does not fire any shortcut while another dialog is open", async () => {
    const onSave = vi.fn<() => void>();
    const onFocusPlan = vi.fn<() => void>();
    const user = userEvent.setup();
    render(
      <>
        <Workspace onSave={onSave} onFocusPlan={onFocusPlan} />
        <dialog open aria-label="Assinar prontuário">
          <button type="button">Cancelar</button>
        </dialog>
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await user.keyboard("{Control>}s{/Control}{Alt>}4{/Alt}");

    expect(onSave).not.toHaveBeenCalled();
    expect(onFocusPlan).not.toHaveBeenCalled();
  });

  it("ignores the keys of an IME composition", () => {
    const onFocusPlan = vi.fn<() => void>();
    render(<Workspace onSave={() => undefined} onFocusPlan={onFocusPlan} />);

    fireEvent.keyDown(screen.getByRole("textbox"), {
      code: "Digit4",
      key: "4",
      altKey: true,
      isComposing: true,
    });

    expect(onFocusPlan).not.toHaveBeenCalled();
  });
});
