import { screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Field } from "./field";
import { Form } from "./form";

// QA 06/10: a form sent before React hydrates is the browser's native submission. A GET would put
// every field, the password included, in the URL, the history, the proxy logs and the Referer.

function SignInForm({ onValid }: { readonly onValid: () => void }) {
  return (
    <Form aria-label="Entrar" onSubmit={onValid}>
      <Field label="E-mail" name="email" required>
        {(control) => <input {...control} type="email" />}
      </Field>
      <Field label="Senha" name="password" required>
        {(control) => <input {...control} type="password" />}
      </Field>
      <button type="submit">Entrar</button>
    </Form>
  );
}

/** The server's HTML, as a browser without the page's JavaScript has it. */
function serverHtml(): HTMLDivElement {
  document.body.replaceChildren();
  const container = document.createElement("div");
  container.innerHTML = renderToString(<SignInForm onValid={vi.fn()} />);
  document.body.append(container);
  return container;
}

describe("Form before hydration", () => {
  it("is a POST whose address carries no field", () => {
    serverHtml();
    const form = screen.getByRole("form", { name: "Entrar" });

    if (!(form instanceof HTMLFormElement)) throw new Error("not a form");
    expect(form.method).toBe("post");
    expect(new URL(form.action).search).toBe("");
  });

  it("keeps method=post whatever the caller spreads", () => {
    const props: Record<string, string> = { method: "get", action: "/login?x=1" };
    document.body.innerHTML = renderToString(
      <Form aria-label="Busca" onSubmit={vi.fn()} {...props}>
        <input name="q" />
      </Form>,
    );

    const form = screen.getByRole("form", { name: "Busca" });
    if (!(form instanceof HTMLFormElement)) throw new Error("not a form");
    expect(form.method).toBe("post");
    expect(form.getAttribute("action")).toBeNull();
  });
});
