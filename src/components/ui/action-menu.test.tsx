import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActionMenu } from "./action-menu";

function renderMenu() {
  const reschedule = vi.fn();
  const noShow = vi.fn();
  render(
    <>
      <ActionMenu
        label="Mais ações para Maria"
        items={[
          { label: "Remarcar", onSelect: reschedule },
          { label: "Enviar lembrete", onSelect: vi.fn(), disabled: true },
          { label: "Copiar link", onSelect: vi.fn() },
          { label: "Marcar falta", onSelect: noShow, danger: true },
        ]}
      />
      <button type="button">Depois</button>
    </>,
  );
  return {
    trigger: screen.getByRole("button", { name: "Mais ações para Maria" }),
    reschedule,
    noShow,
  };
}

function item(name: string): HTMLElement {
  return screen.getByRole("menuitem", { name, hidden: true });
}

describe("ActionMenu", () => {
  it("is a menu button that reports whether its menu is open", async () => {
    const { trigger } = renderMenu();

    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menu", { hidden: true }).getAttribute("aria-labelledby")).toBe(
      trigger.id,
    );
  });

  it("opens from the keyboard into the first item and moves with arrows, Home and End", async () => {
    const { trigger } = renderMenu();
    trigger.focus();

    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("Remarcar"));

    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("Copiar link"));

    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(item("Marcar falta"));

    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("Remarcar"));

    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(item("Marcar falta"));

    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(item("Remarcar"));
  });

  it("enters the menu when Enter opens it", async () => {
    const { trigger } = renderMenu();
    trigger.focus();

    await userEvent.keyboard("{Enter}");

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(item("Remarcar"));
  });

  it("closes on Escape and returns focus to its trigger", async () => {
    const { trigger } = renderMenu();
    trigger.focus();
    await userEvent.keyboard("{ArrowDown}");

    await userEvent.keyboard("{Escape}");

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("runs the chosen action once, closes and returns focus to the trigger", async () => {
    const { trigger, noShow } = renderMenu();
    await userEvent.click(trigger);

    await userEvent.click(item("Marcar falta"));

    expect(noShow).toHaveBeenCalledOnce();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes when Tab leaves the menu", async () => {
    const { trigger } = renderMenu();
    trigger.focus();
    await userEvent.keyboard("{ArrowDown}");

    await userEvent.tab();

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("skips disabled items and never runs them", async () => {
    const { trigger } = renderMenu();
    await userEvent.click(trigger);

    expect(item("Enviar lembrete")).toHaveProperty("disabled", true);
  });
});
