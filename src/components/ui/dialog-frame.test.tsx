import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { DialogFrame } from "./dialog-frame";

function ReferralHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Encaminhar</Button>
      {open ? (
        <DialogFrame
          title="Encaminhar paciente"
          onClose={() => setOpen(false)}
          actions={
            <>
              <Button onClick={() => setOpen(false)}>Cancelar</Button>
              <Button variant="primary">Encaminhar agora</Button>
            </>
          }
        >
          <label>
            Motivo
            <input data-autofocus />
          </label>
        </DialogFrame>
      ) : null}
    </>
  );
}

function dialog(): HTMLElement {
  return screen.getByRole("dialog", { hidden: true });
}

describe("DialogFrame", () => {
  it("is named by its h2 title and focuses the field marked for it", async () => {
    render(<ReferralHarness />);

    await userEvent.click(screen.getByRole("button", { name: "Encaminhar" }));

    expect(screen.getByRole("heading", { level: 2, name: "Encaminhar paciente" })).toBeTruthy();
    expect(dialog().getAttribute("aria-labelledby")).toBe(
      screen.getByRole("heading", { level: 2 }).id,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Motivo"));
  });

  it("closes on Escape and gives focus back to the button that opened it", async () => {
    render(<ReferralHarness />);
    const opener = screen.getByRole("button", { name: "Encaminhar" });
    await userEvent.click(opener);

    // jsdom has no Escape-to-cancel: the cancel event is what the browser fires on Escape.
    fireEvent(dialog(), new Event("cancel", { cancelable: true }));

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes from the × button, which has an accessible name", async () => {
    render(<ReferralHarness />);
    const opener = screen.getByRole("button", { name: "Encaminhar" });
    await userEvent.click(opener);

    await userEvent.click(screen.getByRole("button", { name: "Fechar" }));

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("puts the actions in a footer after the scrollable body", async () => {
    render(<ReferralHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Encaminhar" }));

    const footer = screen.getByRole("button", { name: "Encaminhar agora" }).parentElement;
    const body = screen.getByLabelText("Motivo").closest("[data-dialog-body]");
    expect(body?.className).toContain("overflow-y-auto");
    expect(footer?.tagName).toBe("FOOTER");
  });
});

describe("DialogFrame with data the user typed", () => {
  const DISCARD_TITLE = "Descartar os dados digitados?";

  async function openAndType(): Promise<HTMLElement> {
    render(<ReferralHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Encaminhar" }));
    await userEvent.type(screen.getByLabelText("Motivo"), "Dor lombar");
    return screen.getByRole("dialog", { name: "Encaminhar paciente", hidden: true });
  }

  function confirmation(): HTMLElement {
    return screen.getByRole("dialog", { name: DISCARD_TITLE, hidden: true });
  }

  it("asks in the app, starting on the safe choice, before the × discards it", async () => {
    await openAndType();

    await userEvent.click(screen.getByRole("button", { name: "Fechar" }));

    expect(confirmation()).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Continuar editando" }));
    expect(screen.getByRole("dialog", { name: "Encaminhar paciente", hidden: true })).toBeTruthy();
  });

  it("keeps the form on Escape and gives focus back to the field being edited (08/05, D17)", async () => {
    await openAndType();
    const closeButton = screen.getByRole("button", { name: "Fechar" });
    await userEvent.click(closeButton);

    fireEvent(confirmation(), new Event("cancel", { cancelable: true }));

    expect(screen.queryByRole("dialog", { name: DISCARD_TITLE, hidden: true })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Motivo").value).toBe("Dor lombar");
    expect(document.activeElement).toBe(screen.getByLabelText("Motivo"));
  });

  it("closes after the user chooses to discard, from Escape on the form", async () => {
    const form = await openAndType();

    fireEvent(form, new Event("cancel", { cancelable: true }));
    await userEvent.click(screen.getByRole("button", { name: "Descartar" }));

    expect(screen.queryByRole("dialog", { name: "Encaminhar paciente", hidden: true })).toBeNull();
    expect(screen.queryByRole("dialog", { name: DISCARD_TITLE, hidden: true })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Encaminhar" }));
  });

  it("discards from a footer button marked as a dismissal only after the choice", async () => {
    await openAndType();
    // The harness's Cancelar is a plain button; mark it the way the forms mark theirs.
    const cancel = screen.getByRole("button", { name: "Cancelar" });
    cancel.setAttribute("data-dialog-dismiss", "");

    await userEvent.click(cancel);
    expect(screen.getByRole("dialog", { name: "Encaminhar paciente", hidden: true })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Descartar" }));

    expect(screen.queryByRole("dialog", { name: "Encaminhar paciente", hidden: true })).toBeNull();
  });
});
