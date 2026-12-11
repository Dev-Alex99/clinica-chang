import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Field } from "./field";

function CpfField({ error }: { readonly error?: string }) {
  return (
    <form
      aria-label="Paciente"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <Field label="CPF" hint="Somente os 11 números." error={error}>
        {(control) => <input {...control} name="cpf" />}
      </Field>
      <button type="submit">Salvar</button>
    </form>
  );
}

const ERROR = "Digite os 11 números do CPF.";

describe("Field", () => {
  it("labels the control and links the hint to it", () => {
    render(<CpfField />);

    const input = screen.getByLabelText("CPF");
    const hintId = input.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(hintId)?.textContent).toBe("Somente os 11 números.");
  });

  it("does not show an error before the user leaves the field", async () => {
    render(<CpfField error={ERROR} />);

    const input = screen.getByLabelText("CPF");
    await userEvent.type(input, "123");

    expect(screen.queryByText(ERROR)).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the error after blur, marks the control invalid and describes it", async () => {
    render(<CpfField error={ERROR} />);

    const input = screen.getByLabelText("CPF");
    await userEvent.type(input, "123");
    await userEvent.tab();

    expect(screen.getByText(ERROR)).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([
      "Somente os 11 números.",
      ERROR,
    ]);
  });

  it("shows the error once the form is submitted, even if the field was never touched", () => {
    render(<CpfField error={ERROR} />);

    fireEvent.submit(screen.getByRole("form", { name: "Paciente" }));

    expect(screen.getByText(ERROR)).toBeTruthy();
    expect(screen.getByLabelText("CPF").getAttribute("aria-invalid")).toBe("true");
  });

  it("clears the invalid state as soon as the error goes away", async () => {
    const { rerender } = render(<CpfField error={ERROR} />);
    await userEvent.click(screen.getByLabelText("CPF"));
    await userEvent.tab();

    rerender(<CpfField />);

    expect(screen.queryByText(ERROR)).toBeNull();
    expect(screen.getByLabelText("CPF").getAttribute("aria-invalid")).toBeNull();
  });
});
