import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Tabs } from "./tabs";

function renderTabs() {
  render(
    <Tabs
      label="Início"
      tabs={[
        { id: "fila", label: "Fila e agenda", content: <p>Três pacientes aguardando.</p> },
        { id: "pendencias", label: "Pendências", content: <p>Dois laudos sem assinatura.</p> },
        { id: "modelos", label: "Modelos", content: <p>Seus modelos.</p> },
      ]}
    />,
  );
}

describe("Tabs", () => {
  it("shows only the first panel, named by its tab", () => {
    renderTabs();

    const tab = screen.getByRole("tab", { name: "Fila e agenda" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "Fila e agenda" }).textContent).toBe(
      "Três pacientes aguardando.",
    );
    expect(screen.queryByText("Dois laudos sem assinatura.")).toBeNull();
  });

  it("is one Tab stop whose selection follows the arrow keys, Home and End", async () => {
    renderTabs();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Fila e agenda" }));

    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Pendências" }));
    expect(screen.getByText("Dois laudos sem assinatura.")).toBeTruthy();

    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Modelos" }).getAttribute("aria-selected")).toBe("true");

    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Fila e agenda" }).getAttribute("aria-selected")).toBe(
      "true",
    );

    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Modelos" }).getAttribute("aria-selected")).toBe("true");

    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Fila e agenda" }).getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("tab", { name: "Modelos" }).getAttribute("tabindex")).toBe("-1");
  });

  it("selects a tab on click", async () => {
    renderTabs();

    await userEvent.click(screen.getByRole("tab", { name: "Modelos" }));

    expect(screen.getByRole("tabpanel", { name: "Modelos" }).textContent).toBe("Seus modelos.");
  });
});
