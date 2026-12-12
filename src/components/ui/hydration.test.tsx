import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DisabledUntilHydrated } from "./hydration";

// QA 06/10: typed into or sent before React hydrates, a server-rendered form loses what was typed
// or is sent by the browser itself.

function SignIn() {
  return (
    <form method="post" noValidate aria-label="Entrar" className="flex flex-col gap-4">
      <DisabledUntilHydrated>
        <label>
          Senha
          <input type="password" name="password" />
        </label>
        <button type="submit">Entrar</button>
      </DisabledUntilHydrated>
    </form>
  );
}

function disabled(element: HTMLElement): boolean {
  return element.matches(":disabled");
}

describe("DisabledUntilHydrated", () => {
  it("keeps the server's controls disabled until React hydrates them", async () => {
    document.body.replaceChildren();
    const container = document.createElement("div");
    container.innerHTML = renderToString(<SignIn />);
    document.body.append(container);

    expect(disabled(screen.getByLabelText("Senha"))).toBe(true);
    expect(disabled(screen.getByRole("button", { name: "Entrar" }))).toBe(true);

    const root = await act(async () => hydrateRoot(container, <SignIn />));

    expect(disabled(screen.getByLabelText("Senha"))).toBe(false);
    expect(disabled(screen.getByRole("button", { name: "Entrar" }))).toBe(false);
    act(() => root.unmount());
  });

  it("is enabled at once in a tree first rendered in the browser", () => {
    render(<SignIn />);

    expect(disabled(screen.getByLabelText("Senha"))).toBe(false);
    expect(screen.getByRole("form", { name: "Entrar" }).querySelector("fieldset")?.className).toBe(
      "contents",
    );
  });
});
