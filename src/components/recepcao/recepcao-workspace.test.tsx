import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RecepcaoWorkspace } from "./recepcao-workspace";

describe("RecepcaoWorkspace navigation (09/03)", () => {
  it.each([
    ["queue", "Recepção"],
    ["agenda", "Agenda"],
    ["patients", "Pacientes"],
  ] as const)("titles the %s section %j, as the app bar names it", (view, title) => {
    render(
      <RecepcaoWorkspace view={view}>
        <p>conteúdo</p>
      </RecepcaoWorkspace>,
    );

    expect(screen.getByRole("heading", { level: 1, name: title })).toBeDefined();
  });

  it("leaves the sections to the app bar: no second navigation on the page", () => {
    render(
      <RecepcaoWorkspace view="queue">
        <p>conteúdo</p>
      </RecepcaoWorkspace>,
    );

    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("button", { name: "TVs da sala de espera" })).toBeDefined();
  });
});
