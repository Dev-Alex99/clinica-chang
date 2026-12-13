import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogFrame } from "@/components/ui/dialog-frame";

const DISCARD_TITLE = "Descartar os dados digitados?";

/** A slot row whose "Agendar" button goes away once the slot is booked, as in the agenda. */
function BookingHarness({ removeRowOnBook = false }: { readonly removeRowOnBook?: boolean }) {
  const [open, setOpen] = useState(false);
  const [booked, setBooked] = useState(false);
  return (
    <main>
      <section aria-label="Grade" data-focus-return="agenda-grade">
        {removeRowOnBook && booked ? null : (
          <div data-focus-return="slot-0900">
            {booked ? (
              <span>Agendado</span>
            ) : (
              <Button onClick={() => setOpen(true)}>Agendar</Button>
            )}
          </div>
        )}
      </section>
      {open ? (
        <DialogFrame
          title="Novo agendamento"
          onClose={() => setOpen(false)}
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false);
                setBooked(true);
              }}
            >
              Confirmar agendamento
            </Button>
          }
        >
          <label>
            Observações
            <input data-autofocus />
          </label>
        </DialogFrame>
      ) : null}
    </main>
  );
}

function formDialog(): HTMLElement {
  return screen.getByRole("dialog", { name: "Novo agendamento", hidden: true });
}

/** jsdom lays nothing out: every box is 0×0 at the origin, so a negative point is outside. */
function clickBackdrop(dialog: HTMLElement): void {
  fireEvent.mouseDown(dialog, { clientX: -10, clientY: -10 });
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
}

describe("ModalDialog focus on close", () => {
  it("gives the focus to the nearest data-focus-return container when the opener is gone", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));

    await userEvent.click(screen.getByRole("button", { name: "Confirmar agendamento" }));

    const row = screen.getByText("Agendado").parentElement;
    expect(document.activeElement).toBe(row);
    expect(row?.getAttribute("tabindex")).toBe("-1");
  });

  it("goes up to the next container when the nearest is gone too", async () => {
    render(<BookingHarness removeRowOnBook />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));

    await userEvent.click(screen.getByRole("button", { name: "Confirmar agendamento" }));

    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Grade" }));
  });

  it("falls back to <main>, never <body>, when no container survives", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const [gone, setGone] = useState(false);
      return (
        <main>
          {gone ? null : (
            <div data-focus-return="row">
              <Button onClick={() => setOpen(true)}>Estornar</Button>
            </div>
          )}
          {open ? (
            <DialogFrame
              title="Estornar pagamento"
              onClose={() => setOpen(false)}
              actions={
                <Button
                  onClick={() => {
                    setOpen(false);
                    setGone(true);
                  }}
                >
                  Confirmar estorno
                </Button>
              }
            >
              <p>Motivo</p>
            </DialogFrame>
          ) : null}
        </main>
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Estornar" }));

    await userEvent.click(screen.getByRole("button", { name: "Confirmar estorno" }));

    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("finds a container re-rendered elsewhere by its data-focus-return key", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const [column, setColumn] = useState<"a" | "b">("a");
      const card = (
        <article key={column} data-focus-return="encounter-1" aria-label="Cartão">
          {column === "a" ? <Button onClick={() => setOpen(true)}>Encaminhar</Button> : null}
        </article>
      );
      return (
        <main>
          <section>{column === "a" ? card : null}</section>
          <section>{column === "b" ? card : null}</section>
          {open ? (
            <DialogFrame
              title="Encaminhar"
              onClose={() => setOpen(false)}
              actions={
                <Button
                  onClick={() => {
                    setOpen(false);
                    setColumn("b");
                  }}
                >
                  Confirmar
                </Button>
              }
            >
              <p>Sala</p>
            </DialogFrame>
          ) : null}
        </main>
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Encaminhar" }));

    await userEvent.click(screen.getByRole("button", { name: "Confirmar" }));

    expect(document.activeElement).toBe(screen.getByRole("article", { name: "Cartão" }));
  });

  it("moves the focus on when the opener it went back to disappears right after", async () => {
    let reload: () => void = () => undefined;
    function Harness() {
      const [open, setOpen] = useState(false);
      const [reloaded, setReloaded] = useState(false);
      reload = () => setReloaded(true);
      return (
        <main>
          <div data-focus-return="slot" aria-label="Horário" role="group">
            {reloaded ? null : <Button onClick={() => setOpen(true)}>Agendar</Button>}
          </div>
          {open ? (
            <DialogFrame title="Novo agendamento" onClose={() => setOpen(false)}>
              <p>Corpo</p>
            </DialogFrame>
          ) : null}
        </main>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Agendar" });
    await userEvent.click(opener);
    await userEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(document.activeElement).toBe(opener);

    // The list reloads after the close: the opener is replaced without user input.
    await act(async () => {
      reload();
      // The guard watches DOM mutations, which report in a microtask.
      await Promise.resolve();
    });

    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Horário" }));
  });
});

describe("Click outside a dialog: one rule for all", () => {
  it("closes a dialog with nothing typed", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));

    clickBackdrop(formDialog());

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("asks before discarding what was typed, and keeps the form on 'Continuar editando'", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));
    await userEvent.type(screen.getByLabelText("Observações"), "Retorno");

    clickBackdrop(formDialog());
    expect(screen.getByRole("dialog", { name: DISCARD_TITLE, hidden: true })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Continuar editando" }));

    expect(screen.getByLabelText<HTMLInputElement>("Observações").value).toBe("Retorno");
  });

  it("gives the focus back to the field being edited on 'Continuar editando' (08/05, D17)", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));
    await userEvent.type(screen.getByLabelText("Observações"), "Retorno");

    // The click moves the focus off the field (in a browser, a backdrop click focuses the dialog).
    await userEvent.click(screen.getByRole("button", { name: "Fechar" }));
    await userEvent.click(screen.getByRole("button", { name: "Continuar editando" }));

    expect(document.activeElement).toBe(screen.getByLabelText("Observações"));
  });

  it("does not close on a press inside that is released on the backdrop", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));

    fireEvent.mouseDown(screen.getByLabelText("Observações"));
    fireEvent.click(formDialog(), { clientX: -10, clientY: -10 });

    expect(formDialog()).toBeTruthy();
  });

  it("cancels a confirmation, the safe choice", async () => {
    let cancelled = 0;
    render(
      <ConfirmDialog
        title="Excluir?"
        confirmLabel="Excluir"
        onConfirm={() => undefined}
        onCancel={() => {
          cancelled += 1;
        }}
      />,
    );

    clickBackdrop(screen.getByRole("dialog", { name: "Excluir?", hidden: true }));

    expect(cancelled).toBe(1);
  });
});

describe("Leaving the page with a typed dialog", () => {
  function unload(): boolean {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("asks the browser to warn only while the dialog holds typed data", async () => {
    render(<BookingHarness />);
    await userEvent.click(screen.getByRole("button", { name: "Agendar" }));
    expect(unload()).toBe(false);

    await userEvent.type(screen.getByLabelText("Observações"), "Retorno");
    expect(unload()).toBe(true);

    fireEvent(formDialog(), new Event("cancel", { cancelable: true }));
    await userEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(unload()).toBe(false);
  });
});
