import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductTourOutcome } from "@/lib/product-tour/product-tour-outcomes";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { ProductTour } from "./product-tour";
import type { ProductTourStep } from "./product-tour";

const STEPS: readonly ProductTourStep[] = [
  {
    id: "home",
    title: "Início",
    body: "Sua fila, sua agenda e o que está pendente.",
    targets: ["#home"],
  },
  { id: "missing", title: "Algo ausente", body: "Não está na tela.", targets: ["#nowhere"] },
  {
    id: "hidden",
    title: "Algo escondido",
    body: "Existe, mas não aparece.",
    targets: ["#hidden-entry"],
  },
  { id: "soap", title: "Atendimento", body: "Subjetivo, objetivo, avaliação e plano." },
  {
    id: "search",
    title: "Buscar paciente",
    body: "Ctrl K de qualquer tela.",
    targets: ["#search"],
  },
];

/** jsdom lays nothing out: an element counts as on screen unless it sits under `[hidden]`. */
function stubLayout(): void {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function rects(this: Element) {
    const shown = this.closest("[hidden]") === null;
    return { length: shown ? 1 : 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] };
  });
}

interface HarnessProps {
  readonly steps?: readonly ProductTourStep[];
  readonly pathname?: string;
  readonly arrivedFor?: number | null;
  readonly onFinish?: (outcome: ProductTourOutcome) => void;
  readonly onNavigate?: (route: string, index: number) => void;
}

function Harness({
  steps = STEPS,
  pathname = "/atendimento",
  arrivedFor = null,
  onFinish = () => undefined,
  onNavigate = () => undefined,
}: HarnessProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <a id="home" href="#inicio">
        Início
      </a>
      <div hidden>
        <a id="hidden-entry" href="#escondido">
          Escondido
        </a>
      </div>
      <button id="search" type="button">
        Buscar paciente
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Rever o tour
      </button>
      {open && (
        <ProductTour
          label="Conhecer o CuraDesk"
          steps={steps}
          pathname={pathname}
          arrivedFor={arrivedFor}
          targetTimeoutMs={0}
          onNavigate={onNavigate}
          onFinish={(outcome) => {
            onFinish(outcome);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

async function openTour(props: HarnessProps = {}) {
  const user = userEvent.setup();
  render(<Harness {...props} />);
  await user.click(screen.getByRole("button", { name: "Rever o tour" }));
  return user;
}

function tourDialog(): HTMLElement {
  return screen.getByRole("dialog");
}

/** Waits for the step named `title` (resolving a step may wait for a timer). */
function stepNamed(title: string): Promise<HTMLElement> {
  return screen.findByRole("dialog", { name: title });
}

describe("ProductTour (spec 07, ticket 03)", () => {
  beforeEach(() => {
    stubLayout();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("names the dialog by the step, shows the progress and focuses Próximo", async () => {
    await openTour();

    await stepNamed("Início");
    const describedBy = tourDialog().getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe(
      "Sua fila, sua agenda e o que está pendente.",
    );
    expect(screen.getByText("1 de 5")).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Próximo" }));
    expect(screen.queryByRole("button", { name: "Anterior" })).toBeNull();
    expect(screen.getByTestId("tour-spotlight")).not.toBeNull();
    await expectNoSeriousAxeViolations(document.body);
  });

  it("skips steps whose target is absent or hidden, and comes back over them", async () => {
    const user = await openTour();

    await user.click(screen.getByRole("button", { name: "Próximo" }));

    await stepNamed("Atendimento");
    expect(screen.getByText("4 de 5")).not.toBeNull();
    // A step without a target is centred, with no spotlight.
    expect(screen.queryByTestId("tour-spotlight")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    await stepNamed("Início");
  });

  it("completes on Concluir and returns focus to where it was", async () => {
    const onFinish = vi.fn();
    const user = await openTour({ onFinish });

    await user.click(screen.getByRole("button", { name: "Próximo" }));
    await stepNamed("Atendimento");
    await user.click(screen.getByRole("button", { name: "Próximo" }));
    await stepNamed("Buscar paciente");
    await user.click(screen.getByRole("button", { name: "Concluir" }));

    expect(onFinish).toHaveBeenCalledExactlyOnceWith("COMPLETED");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rever o tour" }));
  });

  it("gives the focus to <main>, never <body>, when the element that opened it is gone", async () => {
    // The account menu closes when "Rever o tour" is chosen, and a step on another page
    // replaces the page the tour was opened from.
    function MenuHarness() {
      const [open, setOpen] = useState(false);
      return (
        <main>
          <a id="home" href="#inicio">
            Início
          </a>
          {!open && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
              }}
            >
              Rever o tour
            </button>
          )}
          {open && (
            <ProductTour
              label="Conhecer o CuraDesk"
              steps={STEPS.slice(0, 1)}
              pathname="/atendimento"
              targetTimeoutMs={0}
              onNavigate={() => undefined}
              onFinish={() => {
                setOpen(false);
              }}
            />
          )}
        </main>
      );
    }
    const user = userEvent.setup();
    render(<MenuHarness />);
    await user.click(screen.getByRole("button", { name: "Rever o tour" }));
    await stepNamed("Início");

    act(() => {
      fireEvent(tourDialog(), new Event("cancel", { cancelable: true }));
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("is skipped with Pular tour or Escape", async () => {
    const onFinish = vi.fn();
    const user = await openTour({ onFinish });

    await user.click(screen.getByRole("button", { name: "Pular tour" }));
    expect(onFinish).toHaveBeenLastCalledWith("DISMISSED");

    await user.click(screen.getByRole("button", { name: "Rever o tour" }));
    act(() => {
      fireEvent(tourDialog(), new Event("cancel", { cancelable: true }));
    });
    expect(onFinish).toHaveBeenLastCalledWith("DISMISSED");
    expect(onFinish).toHaveBeenCalledTimes(2);
  });

  it("moves with the arrow keys", async () => {
    const user = await openTour();

    await user.keyboard("{ArrowRight}");
    await stepNamed("Atendimento");
    await user.keyboard("{ArrowLeft}");
    await stepNamed("Início");
  });

  it("opens a step's page first, and skips it when that page does not hold it", async () => {
    const steps: readonly ProductTourStep[] = [
      { id: "intro", title: "Bem-vindo", body: "Um passeio curto." },
      {
        id: "call",
        title: "Chamar próximo",
        body: "Chama quem espera.",
        targets: ["#call"],
        route: "/atendimento",
      },
      { id: "end", title: "Pronto", body: "É isso." },
    ];
    const onNavigate = vi.fn();
    const user = await openTour({ steps, pathname: "/pacientes", onNavigate });

    await user.click(screen.getByRole("button", { name: "Próximo" }));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("/atendimento", 1);
  });

  it("does not navigate twice for a step whose page redirected elsewhere", async () => {
    const steps: readonly ProductTourStep[] = [
      { id: "admin", title: "Equipe", body: "Convites.", targets: ["#team"], route: "/admin" },
      { id: "end", title: "Pronto", body: "É isso." },
    ];
    const onNavigate = vi.fn();
    await openTour({ steps, pathname: "/recepcao", arrivedFor: 0, onNavigate });

    expect(onNavigate).not.toHaveBeenCalled();
    await stepNamed("Pronto");
  });
});
