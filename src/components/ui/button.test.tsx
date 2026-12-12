import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FormEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button, ButtonLink } from "./button";
import { PlusIcon } from "./icons";

describe("Button", () => {
  it("is a plain button by default, so it never submits a form by accident", async () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    const onClick = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <Button onClick={onClick}>Chamar</Button>
      </form>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Chamar" }));

    expect(onClick).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ["primary", "bg-primary-600"],
    ["secondary", "border-neutral-300"],
    ["ghost", "bg-transparent"],
    ["danger", "bg-danger-solid"],
  ] as const)("paints the %s variant with its own surface", (variant, surface) => {
    render(<Button variant={variant}>Salvar</Button>);

    expect(screen.getByRole("button", { name: "Salvar" }).className).toContain(surface);
  });

  it("offers two heights and a 44 px touch target on coarse pointers", () => {
    render(
      <>
        <Button size="sm">Pequeno</Button>
        <Button>Médio</Button>
      </>,
    );

    expect(screen.getByRole("button", { name: "Pequeno" }).className).toContain("h-8");
    const medium = screen.getByRole("button", { name: "Médio" }).className;
    expect(medium).toContain("h-10");
    expect(medium).toContain("pointer-coarse:min-h-11");
  });

  it("keeps its label while loading, announces it is busy and ignores clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button variant="primary" loading onClick={onClick}>
        Assinar
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Assinar" });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("shows a decorative leading icon that does not change the accessible name", () => {
    render(<Button icon={<PlusIcon />}>Novo paciente</Button>);

    const button = screen.getByRole("button", { name: "Novo paciente" });
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("ButtonLink", () => {
  it("is a link that looks like a button of the same variant", () => {
    render(
      <ButtonLink href="/recepcao/agenda" variant="primary">
        Abrir agenda
      </ButtonLink>,
    );

    const link = screen.getByRole("link", { name: "Abrir agenda" });
    expect(link.getAttribute("href")).toBe("/recepcao/agenda");
    expect(link.className).toContain("bg-primary-600");
  });

  it("saves a file the API serves instead of navigating to it", () => {
    render(
      <ButtonLink href="/api/v1/payments/export.csv" target="download" icon={<PlusIcon />}>
        Exportar CSV
      </ButtonLink>,
    );

    const link = screen.getByRole("link", { name: "Exportar CSV" });
    expect(link.getAttribute("href")).toBe("/api/v1/payments/export.csv");
    expect(link.hasAttribute("download")).toBe(true);
    expect(link.hasAttribute("target")).toBe(false);
    expect(link.className).toContain("border-neutral-300");
  });

  it("opens a document in a new tab without handing it the opener", () => {
    render(
      <ButtonLink
        href="/api/v1/payments/p-1/receipt"
        target="external"
        variant="ghost"
        size="sm"
        aria-label="Abrir recibo REC-1 (PDF)"
      >
        Recibo
      </ButtonLink>,
    );

    const link = screen.getByRole("link", { name: "Abrir recibo REC-1 (PDF)" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.hasAttribute("download")).toBe(false);
    expect(link.className).toContain("h-8");
  });
});
