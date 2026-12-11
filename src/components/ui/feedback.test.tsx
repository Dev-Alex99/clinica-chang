import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { InlineAlert } from "./inline-alert";
import { LoadingState } from "./loading-state";

describe("InlineAlert", () => {
  it("interrupts assistive technology only for errors", () => {
    render(
      <>
        <InlineAlert tone="error">Não foi possível salvar. Tente de novo.</InlineAlert>
        <InlineAlert tone="success">Paciente encaminhado.</InlineAlert>
      </>,
    );

    expect(screen.getByRole("alert").textContent).toContain("Não foi possível salvar.");
    expect(screen.getByRole("status").textContent).toContain("Paciente encaminhado.");
  });

  it.each(["info", "success", "warning", "error"] as const)(
    "pairs the %s tone with an icon, never colour alone",
    (tone) => {
      const { container } = render(<InlineAlert tone={tone}>Mensagem</InlineAlert>);

      expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    },
  );

  it("shows an optional title above the message", () => {
    render(
      <InlineAlert tone="warning" title="Sessão quase expirando">
        Salve o rascunho.
      </InlineAlert>,
    );

    expect(screen.getByText("Sessão quase expirando").tagName).toBe("P");
  });
});

describe("EmptyState", () => {
  it("says what is empty and offers the next step", () => {
    render(
      <EmptyState
        title="Nenhuma pendência"
        description="Tudo em dia!"
        action={<Button>Ver agenda</Button>}
      />,
    );

    expect(screen.getByText("Nenhuma pendência")).toBeTruthy();
    expect(screen.getByText("Tudo em dia!")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver agenda" })).toBeTruthy();
  });
});

describe("LoadingState", () => {
  it("is a busy status named for what is loading, drawn as a skeleton", () => {
    const { container } = render(<LoadingState label="Carregando pacientes" />);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toBe("Carregando pacientes");
    expect(container.querySelectorAll("[data-skeleton-row]").length).toBeGreaterThan(0);
  });
});
