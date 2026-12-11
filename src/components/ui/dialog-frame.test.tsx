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
