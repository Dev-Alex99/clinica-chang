import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerUnsavedWork } from "@/lib/client/unsaved-changes";
import { UnsavedWorkLeaveGuard } from "./unsaved-work-leave-guard";

let unregister: (() => void) | null = null;

afterEach(() => {
  unregister?.();
  unregister = null;
});

function renderPage(hasUnsaved: boolean) {
  unregister = registerUnsavedWork({
    hasUnsaved: () => hasUnsaved,
    flush: () => Promise.resolve(false),
  });
  const follow = vi.fn((event: { preventDefault: () => void }) => {
    // Stands in for the router's client-side navigation.
    event.preventDefault();
  });
  render(
    <>
      <UnsavedWorkLeaveGuard />
      <a href="/outra-tela" onClick={follow}>
        Fila
      </a>
    </>,
  );
  return follow;
}

describe("UnsavedWorkLeaveGuard", () => {
  it("lets a link through when nothing is unsaved", async () => {
    const follow = renderPage(false);

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));

    expect(follow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("follows the link only after the user chooses to leave", async () => {
    const follow = renderPage(true);

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));
    expect(follow).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Sair sem salvar" }));

    expect(follow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Sair desta página?", hidden: true })).toBeNull();
  });
});
