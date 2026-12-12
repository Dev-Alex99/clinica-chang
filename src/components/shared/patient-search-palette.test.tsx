import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PatientSearchPalette } from "./patient-search-palette";
import type { PatientSearchAudience } from "./patient-search-palette";

const push = vi.fn<(href: string) => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
}));

function Palette({ audience }: { readonly audience: PatientSearchAudience }) {
  const [isOpen, setIsOpen] = useState(false);
  return <PatientSearchPalette audience={audience} isOpen={isOpen} onOpenChange={setIsOpen} />;
}

const MARIA = "01a262fb-0000-7000-8000-000000000001";
const MARTA = "01a262fb-0000-7000-8000-000000000002";

function patient(id: string, fullName: string, cpf: string) {
  return {
    id,
    cpf,
    cns: null,
    fullName,
    socialName: null,
    birthDate: "1990-01-01",
    biologicalSex: "FEMALE",
    phone: "73999990000",
  };
}

const searches: string[] = [];

function stubApi(chartAccess: Readonly<Record<string, unknown>>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/v1/patients") {
        searches.push(url.searchParams.get("q") ?? "");
        const data = [
          patient(MARIA, "Maria da Silva", "12345678909"),
          patient(MARTA, "Marta Souza", "98765432100"),
        ];
        return Response.json({ data, pagination: { total: 2, limit: 8, offset: 0 } });
      }
      const access = chartAccess[url.pathname.split("/")[4] ?? ""] ?? { basis: "NONE" };
      return Response.json({ data: access });
    }),
  );
}

async function openAndSearch(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.keyboard("{Control>}k{/Control}");
  const input = await screen.findByRole("combobox", {
    name: "Buscar paciente por nome, CPF, CNS ou telefone",
  });
  await user.type(input, "Mar");
  await screen.findByRole("option", { name: /Maria da Silva/ });
  return input;
}

describe("PatientSearchPalette", () => {
  beforeEach(() => {
    push.mockClear();
    searches.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens with Ctrl+K, shows name, age and a masked CPF, and moves through results with the arrows", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);

    const input = await openAndSearch(user);

    const maria = screen.getByRole("option", { name: /Maria da Silva/ });
    expect(maria.textContent).toMatch(/\d+ anos/);
    expect(maria.textContent).toContain("***.456.789-**");
    expect(maria.textContent).not.toContain("123.456.789-09");
    expect(input.getAttribute("aria-activedescendant")).toBe(maria.id);
    await user.keyboard("{ArrowDown}");
    const marta = screen.getByRole("option", { name: /Marta Souza/ });
    expect(input.getAttribute("aria-activedescendant")).toBe(marta.id);
    expect(marta.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowUp}");
    expect(input.getAttribute("aria-activedescendant")).toBe(maria.id);
  });

  it("does not search before 3 characters", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);

    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: /Buscar paciente/ }), "Ma");

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(searches).toEqual([]);
  });

  it("takes a clinician with an encounter assigned today to the workspace", async () => {
    stubApi({ [MARTA]: { basis: "ASSIGNED_ENCOUNTER", encounterId: "enc-1" } });
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);

    await openAndSearch(user);
    await user.keyboard("{ArrowDown}{Enter}");

    await waitFor(() => expect(push).toHaveBeenCalledWith("/atendimento/enc-1"));
  });

  it("takes a clinician without an encounter today to the read-only chart", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);

    await openAndSearch(user);
    await user.keyboard("{Enter}");

    await waitFor(() => expect(push).toHaveBeenCalledWith(`/pacientes/${MARIA}/prontuario`));
  });

  it("takes reception to the patient's record at the front desk", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="RECEPTION" />);

    await openAndSearch(user);
    await user.keyboard("{Enter}");

    expect(push).toHaveBeenCalledWith(`/recepcao?paciente=${MARIA}`);
  });

  it("opens with / outside a text field but never while typing / in a textarea", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(
      <>
        <Palette audience="CLINICIAN" />
        <textarea aria-label="P — Plano Terapêutico" />
        <button type="button">Chamar</button>
      </>,
    );

    await user.type(
      screen.getByRole("textbox", { name: "P — Plano Terapêutico" }),
      "Losartana 50mg 1/dia",
    );
    expect(screen.queryByRole("dialog", { name: "Buscar paciente" })).toBeNull();

    screen.getByRole("button", { name: "Chamar" }).focus();
    await user.keyboard("/");
    expect(await screen.findByRole("dialog", { name: "Buscar paciente" })).toBeDefined();
  });

  it("keeps the focus in the search and gives it back on Escape", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(
      <>
        <Palette audience="CLINICIAN" />
        <button type="button">Chamar</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Chamar" });
    trigger.focus();

    await user.keyboard("{Control>}k{/Control}");
    expect(document.activeElement).toBe(
      await screen.findByRole("combobox", { name: /Buscar paciente/ }),
    );
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Buscar paciente" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on a click outside after a search without asking to discard anything", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);
    await openAndSearch(user);

    const palette = screen.getByRole("dialog", { name: "Buscar paciente" });
    // jsdom lays nothing out: the panel's box is empty, so any pointer position is outside it.
    fireEvent.mouseDown(palette, { clientX: 900, clientY: 900 });
    fireEvent.click(palette, { clientX: 900, clientY: 900 });

    expect(screen.queryByRole("dialog", { name: "Buscar paciente" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: /Descartar/ })).toBeNull();
  });

  it("closes on Escape from the panel after a search without asking to discard anything", async () => {
    stubApi({});
    const user = userEvent.setup();
    render(<Palette audience="CLINICIAN" />);
    await openAndSearch(user);

    // jsdom has no Escape-to-cancel: the cancel event is what the browser fires on Escape.
    fireEvent(
      screen.getByRole("dialog", { name: "Buscar paciente" }),
      new Event("cancel", { cancelable: true }),
    );

    expect(screen.queryByRole("dialog", { name: "Buscar paciente" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: /Descartar/ })).toBeNull();
  });
});
