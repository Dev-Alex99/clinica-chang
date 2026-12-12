import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DateField, TimeField } from "./date-field";
import { Field } from "./field";
import { Form } from "./form";

function BirthDateForm({
  initial = "",
  min,
  max,
  onSubmitValue,
}: {
  readonly initial?: string;
  readonly min?: string;
  readonly max?: string;
  readonly onSubmitValue?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Form aria-label="Paciente" onSubmit={() => onSubmitValue?.(value)}>
      <Field label="Data de nascimento" name="birthDate" required>
        {(control) => (
          <DateField {...control} value={value} onValueChange={setValue} min={min} max={max} />
        )}
      </Field>
      <output aria-label="Valor">{value}</output>
      <button type="submit">Salvar</button>
    </Form>
  );
}

function valueShown(): string {
  return screen.getByLabelText("Valor").textContent ?? "";
}

describe("DateField", () => {
  it("masks typed digits as dd/mm/aaaa and hands the caller an ISO date", async () => {
    render(<BirthDateForm />);

    const input = screen.getByLabelText<HTMLInputElement>(/Data de nascimento/);
    await userEvent.type(input, "10051980");

    expect(input.value).toBe("10/05/1980");
    expect(valueShown()).toBe("1980-05-10");
  });

  it("shows an ISO value from the caller in pt-BR and is a text box, not the browser's picker", () => {
    render(<BirthDateForm initial="2024-12-31" />);

    const input = screen.getByLabelText<HTMLInputElement>(/Data de nascimento/);
    expect(input.value).toBe("31/12/2024");
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("numeric");
  });

  it("keeps a partial date on screen while the caller holds no value", async () => {
    render(<BirthDateForm />);

    const input = screen.getByLabelText<HTMLInputElement>(/Data de nascimento/);
    await userEvent.type(input, "1005");

    expect(input.value).toBe("10/05");
    expect(valueShown()).toBe("");
  });

  it("refuses an impossible date with a pt-BR error and does not submit", async () => {
    const submitted = vi.fn();
    render(<BirthDateForm onSubmitValue={submitted} />);

    const input = screen.getByLabelText<HTMLInputElement>(/Data de nascimento/);
    await userEvent.type(input, "30022024");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(submitted).not.toHaveBeenCalled();
    expect(valueShown()).toBe("");
    expect(screen.getAllByText("Data inexistente: confira o dia e o mês.").length).toBeGreaterThan(
      0,
    );
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("asks to complete a partial date on submit", async () => {
    render(<BirthDateForm />);

    await userEvent.type(screen.getByLabelText(/Data de nascimento/), "1005");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(
      screen.getAllByText("Data incompleta: use o formato dd/mm/aaaa.").length,
    ).toBeGreaterThan(0);
  });

  it("accepts 29/02 in a leap year", async () => {
    render(<BirthDateForm />);

    await userEvent.type(screen.getByLabelText(/Data de nascimento/), "29022024");

    expect(valueShown()).toBe("2024-02-29");
  });

  it("enforces min and max with the limits written in pt-BR", async () => {
    const submitted = vi.fn();
    render(<BirthDateForm min="2025-01-10" max="2025-01-20" onSubmitValue={submitted} />);

    const input = screen.getByLabelText(/Data de nascimento/);
    await userEvent.type(input, "09012025");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(submitted).not.toHaveBeenCalled();
    expect(screen.getAllByText("Informe uma data a partir de 10/01/2025.").length).toBeGreaterThan(
      0,
    );

    await userEvent.clear(input);
    await userEvent.type(input, "21012025");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(submitted).not.toHaveBeenCalled();
    expect(screen.getAllByText("Informe uma data até 20/01/2025.").length).toBeGreaterThan(0);

    await userEvent.clear(input);
    await userEvent.type(input, "15012025");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(submitted).toHaveBeenCalledWith("2025-01-15");
  });

  it("follows the caller when it changes the value (another day picked elsewhere)", async () => {
    function Stepper() {
      const [value, setValue] = useState("2025-03-31");
      return (
        <>
          <label htmlFor="d">Data</label>
          <DateField id="d" value={value} onValueChange={setValue} />
          <button type="button" onClick={() => setValue("2025-04-01")}>
            Próximo dia
          </button>
        </>
      );
    }
    render(<Stepper />);

    await userEvent.click(screen.getByRole("button", { name: "Próximo dia" }));

    expect(screen.getByLabelText<HTMLInputElement>("Data").value).toBe("01/04/2025");
  });

  it("outside a form, puts the last valid date back when left with an invalid one", async () => {
    const onValueChange = vi.fn();
    render(
      <>
        <label htmlFor="d">Data</label>
        <DateField id="d" value="2025-03-31" onValueChange={onValueChange} />
      </>,
    );

    const input = screen.getByLabelText<HTMLInputElement>("Data");
    await userEvent.clear(input);
    await userEvent.type(input, "3102");
    await userEvent.tab();

    expect(input.value).toBe("31/03/2025");
  });
});

function TimeForm({ initial = "" }: { readonly initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Form aria-label="Horário" onSubmit={() => undefined}>
      <Field label="Início" name="start" required>
        {(control) => <TimeField {...control} value={value} onValueChange={setValue} />}
      </Field>
      <output aria-label="Valor">{value}</output>
      <button type="submit">Salvar</button>
    </Form>
  );
}

describe("TimeField", () => {
  it("shows 08:00 in 24 h, without AM/PM", () => {
    render(<TimeForm initial="08:00" />);

    const input = screen.getByLabelText<HTMLInputElement>(/Início/);
    expect(input.value).toBe("08:00");
    expect(input.type).toBe("text");
  });

  it("masks typed digits as HH:mm and hands the caller HH:mm", async () => {
    render(<TimeForm />);

    const input = screen.getByLabelText<HTMLInputElement>(/Início/);
    await userEvent.type(input, "1830");

    expect(input.value).toBe("18:30");
    expect(valueShown()).toBe("18:30");
  });

  it("refuses an hour past 23 with a pt-BR error", async () => {
    render(<TimeForm />);

    await userEvent.type(screen.getByLabelText(/Início/), "2460");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(valueShown()).toBe("");
    expect(screen.getAllByText("Horário inválido: use de 00:00 a 23:59.").length).toBeGreaterThan(
      0,
    );
  });
});
