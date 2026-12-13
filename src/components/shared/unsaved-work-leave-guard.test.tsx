import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerUnsavedWork } from "@/lib/client/unsaved-changes";
import type { UnsavedWork } from "@/lib/client/unsaved-changes";
import { UnsavedWorkLeaveGuard } from "./unsaved-work-leave-guard";

let unregister: (() => void) | null = null;

afterEach(() => {
  unregister?.();
  unregister = null;
});

/** Work that cannot be saved from here (a document not yet issued). */
function unsavableWork(hasUnsaved: boolean): UnsavedWork {
  return {
    hasUnsaved: () => hasUnsaved,
    canFlush: () => false,
    flush: () => Promise.resolve(false),
  };
}

/** A draft that saves when flushed, or fails to (`saves: false`). */
function unsavedDraft(saves: boolean): { readonly work: UnsavedWork; readonly flushes: number[] } {
  let unsaved = true;
  const flushes: number[] = [];
  return {
    flushes,
    work: {
      hasUnsaved: () => unsaved,
      canFlush: () => true,
      flush: () => {
        flushes.push(flushes.length + 1);
        if (saves) unsaved = false;
        return Promise.resolve(saves);
      },
    },
  };
}

function renderPage(work: UnsavedWork) {
  unregister = registerUnsavedWork(work);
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
    const follow = renderPage(unsavableWork(false));

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));

    expect(follow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("follows the link only after the user chooses to leave", async () => {
    const follow = renderPage(unsavableWork(true));

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));
    expect(follow).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Sair sem salvar" }));

    expect(follow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Sair desta página?", hidden: true })).toBeNull();
  });

  it("offers to save an unsaved draft and leave, instead of saying it will be lost (08/05, D19)", async () => {
    const draft = unsavedDraft(true);
    const follow = renderPage(draft.work);

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));
    const question = screen.getByRole("dialog", { name: "Sair desta página?", hidden: true });
    expect(question.textContent).not.toMatch(/perdid/);
    expect(screen.queryByRole("button", { name: "Sair sem salvar" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Salvar rascunho e sair" }));

    expect(draft.flushes).toEqual([1]);
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it("says so when the draft cannot be saved, and leaves only if the user accepts the loss", async () => {
    const draft = unsavedDraft(false);
    const follow = renderPage(draft.work);

    await userEvent.click(screen.getByRole("link", { name: "Fila" }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar rascunho e sair" }));

    const failure = await screen.findByRole("dialog", {
      name: "Não foi possível salvar o rascunho",
      hidden: true,
    });
    expect(failure.textContent).toContain("serão perdidas");
    expect(follow).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Sair sem salvar" }));

    expect(follow).toHaveBeenCalledTimes(1);
  });
});
