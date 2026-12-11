import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { BiologicalSex } from "@/db/schema/enums";
import { CodeAutocomplete } from "./code-autocomplete";
import type { ClinicalCodes } from "./clinical-codes";

interface CatalogItem {
  readonly code: string;
  readonly descriptionPt: string;
  readonly sexRestriction?: "FEMALE" | "MALE" | null;
}

const CATALOG: Readonly<Record<"CID10" | "CIAP2", readonly CatalogItem[]>> = {
  CID10: [
    { code: "I10", descriptionPt: "Hipertensão essencial (primária)", sexRestriction: null },
    { code: "E11", descriptionPt: "Diabetes mellitus tipo 2", sexRestriction: null },
    { code: "G44.2", descriptionPt: "Cefaléia tensional", sexRestriction: null },
    { code: "N40", descriptionPt: "Hiperplasia da próstata", sexRestriction: "MALE" },
  ],
  CIAP2: [{ code: "K86", descriptionPt: "Hipertensão sem complicações" }],
};

function stubCatalog(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const system = url.searchParams.get("system") === "CIAP2" ? "CIAP2" : "CID10";
      const query = (url.searchParams.get("q") ?? "").toLowerCase();
      const data = CATALOG[system].filter(
        (item) =>
          item.code.toLowerCase().startsWith(query) ||
          item.descriptionPt.toLowerCase().includes(query),
      );
      return new Response(JSON.stringify({ system, data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

const NO_CODES: ClinicalCodes = { primaryCid10Code: null, secondaryCid10Codes: [], ciap2Codes: [] };

function Harness({
  initial = NO_CODES,
  patientSex = "FEMALE",
}: {
  readonly initial?: ClinicalCodes;
  readonly patientSex?: BiologicalSex;
}) {
  const [codes, setCodes] = useState(initial);
  return (
    <>
      <CodeAutocomplete
        codes={codes}
        disabled={false}
        onChange={setCodes}
        patientSex={patientSex}
      />
      <output aria-label="Códigos do prontuário">{JSON.stringify(codes)}</output>
    </>
  );
}

function recordedCodes(): unknown {
  return JSON.parse(
    screen.getByRole("status", { name: "Códigos do prontuário" }).textContent ?? "null",
  );
}

describe("CodeAutocomplete", () => {
  it("is a combobox named for both catalogues", () => {
    render(<Harness />);

    expect(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" })).toBeDefined();
  });

  it("adds the first code with Enter as the principal and the next one as secondary", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(<Harness />);
    const search = screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" });

    await user.type(search, "hipertens");
    await screen.findByRole("option", { name: /^CID-10 I10/ });
    await user.keyboard("{Enter}");
    await user.type(search, "diabetes");
    await screen.findByRole("option", { name: /^CID-10 E11/ });
    await user.keyboard("{Enter}");

    expect(recordedCodes()).toEqual({
      primaryCid10Code: "I10",
      secondaryCid10Codes: ["E11"],
      ciap2Codes: [],
    });
    expect(search).toHaveProperty("value", "");
  });

  it("walks the list with the arrows and adds a CIAP-2 code to its own list", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }), "hipertens");
    await screen.findByRole("option", { name: /^CIAP-2 K86/ });
    await user.keyboard("{ArrowDown}{Enter}");

    expect(recordedCodes()).toEqual({
      primaryCid10Code: null,
      secondaryCid10Codes: [],
      ciap2Codes: ["K86"],
    });
  });

  it("makes a code the principal with Shift+Enter, keeping the old principal as secondary", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(
      <Harness initial={{ primaryCid10Code: "I10", secondaryCid10Codes: [], ciap2Codes: [] }} />,
    );

    await user.type(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }), "cefal");
    await screen.findByRole("option", { name: /^CID-10 G44\.2/ });
    await user.keyboard("{Shift>}{Enter}{/Shift}");

    expect(recordedCodes()).toEqual({
      primaryCid10Code: "G44.2",
      secondaryCid10Codes: ["I10"],
      ciap2Codes: [],
    });
  });

  it("removes the last chip with Backspace in the empty search", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{ primaryCid10Code: "I10", secondaryCid10Codes: ["E11"], ciap2Codes: [] }}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }));
    await user.keyboard("{Backspace}");

    expect(recordedCodes()).toEqual({
      primaryCid10Code: "I10",
      secondaryCid10Codes: [],
      ciap2Codes: [],
    });
    expect(screen.queryByRole("button", { name: "Remover código E11" })).toBeNull();
    screen.getByRole("button", { name: "Remover código I10" });
  });

  it("warns, without blocking, when a CID-10 applies only to the patient's other sex", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(<Harness patientSex="FEMALE" />);

    await user.type(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }), "N40");
    await screen.findByRole("option", { name: /^CID-10 N40/ });
    await user.keyboard("{Enter}");

    expect(screen.getByRole("alert").textContent).toBe(
      "O CID-10 N40 se aplica apenas ao sexo masculino, e o sexo registrado do paciente é feminino. Confira o código.",
    );
    expect(recordedCodes()).toEqual({
      primaryCid10Code: "N40",
      secondaryCid10Codes: [],
      ciap2Codes: [],
    });

    await user.click(screen.getByRole("button", { name: "Remover código N40" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not warn when the restricted code matches the patient's sex", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(<Harness patientSex="MALE" />);

    await user.type(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }), "N40");
    await screen.findByRole("option", { name: /^CID-10 N40/ });
    await user.keyboard("{Enter}");

    expect(recordedCodes()).toEqual({
      primaryCid10Code: "N40",
      secondaryCid10Codes: [],
      ciap2Codes: [],
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("checks the codes already on a reopened draft against the patient's sex (review N28)", async () => {
    stubCatalog();
    render(
      <Harness
        patientSex="FEMALE"
        initial={{ primaryCid10Code: "I10", secondaryCid10Codes: ["N40"], ciap2Codes: [] }}
      />,
    );

    expect((await screen.findByRole("alert")).textContent).toBe(
      "O CID-10 N40 se aplica apenas ao sexo masculino, e o sexo registrado do paciente é feminino. Confira o código.",
    );
  });

  it("closes the list with Escape", async () => {
    stubCatalog();
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }), "hipertens");
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
