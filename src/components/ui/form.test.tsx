import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import type { FormErrors } from "./form";
import { Form } from "./form";
import { Field } from "./field";

function NewUserForm({ onValid }: { readonly onValid: () => void }) {
  return (
    <Form aria-label="Novo usuário" onSubmit={onValid}>
      <Field label="Nome completo" name="fullName" required>
        {(control) => <input {...control} type="text" />}
      </Field>
      <Field label="E-mail" name="email" required>
        {(control) => <input {...control} type="email" />}
      </Field>
      <Field label="Senha inicial" name="password" required>
        {(control) => <input {...control} type="password" />}
      </Field>
      <button type="submit">Cadastrar usuário</button>
    </Form>
  );
}

describe("Form", () => {
  it("is never validated by the browser's own bubbles", () => {
    render(<NewUserForm onValid={vi.fn()} />);

    expect(screen.getByRole("form", { name: "Novo usuário" }).hasAttribute("novalidate")).toBe(
      true,
    );
  });

  it("shows every field's pt-BR error at once and does not submit", async () => {
    const onValid = vi.fn();
    render(<NewUserForm onValid={onValid} />);

    await userEvent.type(screen.getByLabelText(/E-mail/), "nao-email");
    await userEvent.click(screen.getByRole("button", { name: "Cadastrar usuário" }));

    expect(onValid).not.toHaveBeenCalled();
    const name = screen.getByLabelText(/Nome completo/);
    const email = screen.getByLabelText(/E-mail/);
    const password = screen.getByLabelText(/Senha inicial/);
    for (const control of [name, email, password]) {
      expect(control.getAttribute("aria-invalid")).toBe("true");
    }
    const described = (control: HTMLElement): string =>
      (control.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
    expect(described(name)).toBe("Preencha este campo.");
    expect(described(email)).toMatch(/^Informe um e-mail válido/);
    expect(described(password)).toBe("Preencha este campo.");
    const summary = screen.getByRole("alert");
    expect(within(summary).getByText("Corrija 3 campos para continuar.")).toBeTruthy();
    expect(within(summary).getByRole("link", { name: /Nome completo/ })).toBeTruthy();
  });

  it("moves focus to the first invalid field in the page's order", async () => {
    render(<NewUserForm onValid={vi.fn()} />);

    await userEvent.type(screen.getByLabelText(/Nome completo/), "Maria Oliveira");
    await userEvent.click(screen.getByRole("button", { name: "Cadastrar usuário" }));

    expect(document.activeElement).toBe(screen.getByLabelText(/E-mail/));
  });

  it("clears a field's error as soon as its value becomes valid", async () => {
    render(<NewUserForm onValid={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Cadastrar usuário" }));

    await userEvent.type(screen.getByLabelText(/Nome completo/), "Maria");

    expect(screen.getByLabelText(/Nome completo/).getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByText("Corrija 2 campos para continuar.")).toBeTruthy();
  });

  it("marks and focuses the field a 422 names, even when it is out of view", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const body = {
      error: {
        code: "VALIDATION_ERROR",
        message: "Nome completo deve ter no máximo 200 caracteres.",
        details: [
          { path: "fullName", message: "Nome completo deve ter no máximo 200 caracteres." },
        ],
      },
    };

    function PatientForm() {
      const [errors, setErrors] = useState<FormErrors>({});
      return (
        <Form
          aria-label="Paciente"
          errors={errors}
          onSubmit={async () => {
            await Promise.resolve();
            setErrors(fieldErrorsFromApiError(body));
          }}
        >
          <Field label="Telefone" name="phone">
            {(control) => <input {...control} type="tel" />}
          </Field>
          <Field label="Nome completo" name="fullName">
            {(control) => <input {...control} type="text" />}
          </Field>
          <button type="submit">Salvar</button>
        </Form>
      );
    }
    render(<PatientForm />);

    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    const fullName = screen.getByLabelText("Nome completo");
    await waitFor(() => {
      expect(document.activeElement).toBe(fullName);
    });
    expect(fullName.getAttribute("aria-invalid")).toBe("true");
    expect(scrolled.mock.contexts).toContain(fullName);
    expect(
      screen.getAllByText("Nome completo deve ter no máximo 200 caracteres.").length,
    ).toBeGreaterThan(0);
    scrolled.mockRestore();
  });

  it("shows each message of a 422 with details once, without the generic one", async () => {
    function ClinicForm({ message }: { readonly message: string }) {
      const [errors, setErrors] = useState<FormErrors>({});
      const [error, setError] = useState<string | null>(null);
      return (
        <Form
          aria-label="Clínica"
          errors={errors}
          error={error}
          onSubmit={async () => {
            await Promise.resolve();
            const body = {
              error: {
                code: "VALIDATION_ERROR",
                message,
                details: [{ path: "cnpj", message: "CNPJ inválido." }],
              },
            };
            setErrors(fieldErrorsFromApiError(body));
            setError(body.error.message);
          }}
        >
          <Field label="CNPJ" name="cnpj">
            {(control) => <input {...control} type="text" />}
          </Field>
          <button type="submit">Salvar</button>
        </Form>
      );
    }

    for (const message of ["CNPJ inválido.", "Dados inválidos."]) {
      const { unmount } = render(<ClinicForm message={message} />);
      await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

      const summary = await screen.findByRole("alert");
      await waitFor(() => {
        expect(within(summary).getByRole("link", { name: "CNPJ" })).toBeTruthy();
      });
      expect(within(summary).getAllByText(/CNPJ inválido\./)).toHaveLength(1);
      expect(within(summary).queryByText("Dados inválidos.")).toBeNull();
      expect(within(summary).getByText("Corrija 1 campo para continuar.")).toBeTruthy();
      unmount();
    }
  });

  it("shows a form-level error and moves focus to it when no field is named", async () => {
    function RoomForm() {
      const [error, setError] = useState<string | null>(null);
      return (
        <Form
          aria-label="Sala"
          error={error}
          onSubmit={() => {
            setError("Já existe uma sala com este código.");
          }}
        >
          <Field label="Código" name="code">
            {(control) => <input {...control} type="text" />}
          </Field>
          <button type="submit">Salvar</button>
        </Form>
      );
    }
    render(<RoomForm />);

    fireEvent.submit(screen.getByRole("form", { name: "Sala" }));

    const summary = await screen.findByRole("alert");
    expect(within(summary).getByText("Já existe uma sala com este código.")).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(summary);
    });
  });
});

describe("fieldErrorsFromApiError", () => {
  it("keeps the first message of each path, from either error shape", () => {
    expect(
      fieldErrorsFromApiError({
        error: {
          message: "Dados inválidos.",
          details: [
            { path: "fullName", message: "Nome muito longo." },
            { path: "fullName", message: "Outro." },
            { path: "address.zipCode", message: "CEP inválido." },
          ],
        },
      }),
    ).toEqual({ fullName: "Nome muito longo.", "address.zipCode": "CEP inválido." });
    expect(fieldErrorsFromApiError({ errors: [{ path: "q", message: "Busca longa." }] })).toEqual({
      q: "Busca longa.",
    });
    expect(fieldErrorsFromApiError(null)).toEqual({});
  });
});
