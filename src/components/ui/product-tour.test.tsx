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

  it("keeps the focus on a visible Próximo on every step, so Enter walks the tour", async () => {
    const steps: readonly ProductTourStep[] = [
      { id: "one", title: "Passo um", body: "Um.", targets: ["#home"] },
      { id: "two", title: "Passo dois", body: "Dois." },
      { id: "three", title: "Passo três", body: "Três.", targets: ["#search"] },
      { id: "four", title: "Passo quatro", body: "Quatro." },
      { id: "five", title: "Passo cinco", body: "Cinco." },
    ];
    // What took the focus, and whether the card around it was still hidden at that moment
    // (a browser ignores `focus()` on an element under `visibility: hidden`).
    const focused: { readonly element: Element; readonly hidden: boolean }[] = [];
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof Element) {
        const card = event.target.closest<HTMLElement>(".ui-tour-card");
        focused.push({ element: event.target, hidden: card?.style.visibility === "hidden" });
      }
    };
    document.addEventListener("focusin", onFocusIn);
    // After each change of the page, where the focus is: never <body> while the tour is open.
    let lostToBody = 0;
    const watcher = new MutationObserver(() => {
      if (screen.queryByRole("dialog") !== null && document.activeElement === document.body) {
        lostToBody += 1;
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    try {
      const user = await openTour({ steps });
      await stepNamed("Passo um");
      const primary = (): HTMLElement =>
        screen.getByRole("button", { name: /^(Próximo|Concluir)$/ });
      expect(document.activeElement).toBe(primary());

      await user.click(primary());
      await stepNamed("Passo dois");
      expect(document.activeElement).toBe(primary());

      await user.keyboard("{Enter}");
      await stepNamed("Passo três");
      await user.keyboard("{Enter}");
      await stepNamed("Passo quatro");
      await user.keyboard("{Enter}");
      await stepNamed("Passo cinco");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Concluir" }));
      expect(focused.filter((entry) => entry.hidden)).toEqual([]);
      // Between two steps the focus stays in the tour, never on <body>.
      expect(lostToBody).toBe(0);
    } finally {
      watcher.disconnect();
      document.removeEventListener("focusin", onFocusIn);
    }
  });

  it("scrolls a target hidden under the sticky app bar out from under it", async () => {
    // The page was scrolled 130 px: "#search" sits at 35 px, under a 64 px app bar.
    document.documentElement.style.setProperty("--app-header-h", "64px");
    const layout = { scrollY: 130 };
    const DOCUMENT_TOP = 165;
    const HEIGHT = 40;
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
      this: HTMLElement,
    ) {
      const top = this.id === "search" ? DOCUMENT_TOP - layout.scrollY : 0;
      const height = this.id === "search" ? HEIGHT : 0;
      return DOMRect.fromRect({ x: 0, y: top, width: 120, height });
    });
    // The browser's `block: "center"`, which centres the target's box grown by its scroll margin.
    const scrollIntoView = vi.fn(function scroll(
      this: HTMLElement,
      options?: ScrollIntoViewOptions,
    ) {
      const margin = Number.parseFloat(this.style.scrollMarginTop || "0");
      expect(options?.block).toBe("center");
      const wantedTop = (900 - (HEIGHT + margin)) / 2 + margin;
      layout.scrollY = Math.max(0, DOCUMENT_TOP - wantedTop);
    });
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    const steps: readonly ProductTourStep[] = [
      { id: "search", title: "Buscar paciente", body: "De qualquer tela.", targets: ["#search"] },
    ];
    try {
      await openTour({ steps });
      await stepNamed("Buscar paciente");

      expect(scrollIntoView).toHaveBeenCalled();
      const target = document.getElementById("search");
      expect(target?.getBoundingClientRect().top).toBeGreaterThanOrEqual(64);
    } finally {
      document.documentElement.style.removeProperty("--app-header-h");
      if (original === undefined) {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(Element.prototype, "scrollIntoView", original);
      }
    }
  });

  it("adds the note of the target it falls back to, such as the menu on a phone", async () => {
    const steps: readonly ProductTourStep[] = [
      {
        id: "search",
        title: "Buscar paciente",
        body: "De qualquer tela.",
        targets: ["#hidden-entry", "#search"],
        targetNotes: { "#search": "Acesse no menu ☰." },
      },
    ];
    await openTour({ steps });

    await stepNamed("Buscar paciente");
    const describedBy = tourDialog().getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe(
      "De qualquer tela. Acesse no menu ☰.",
    );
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
