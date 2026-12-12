import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MedicationsStrip } from "./medications-strip";

const PATIENT_ID = "3f1c6a52-6f0e-4d7b-9a51-0d6c1f8e2b47";
const MEDICATIONS_URL = `/api/v1/patients/${PATIENT_ID}/medications`;

function clinicDateShiftedFromToday(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const HISTORY = [
  {
    id: "med-expired",
    medicationName: "Amoxicilina 500 mg (cápsula)",
    dosage: "1 cápsula",
    frequency: "8/8h",
    isActive: true,
    stoppedAt: clinicDateShiftedFromToday(-1),
  },
  {
    id: "med-in-use",
    medicationName: "Losartana Potássica 50 mg (comprimido)",
    dosage: null,
    frequency: null,
    isActive: true,
    stoppedAt: null,
  },
  {
    id: "med-suspended",
    medicationName: "Metformina 850 mg",
    dosage: null,
    frequency: null,
    isActive: false,
    stoppedAt: clinicDateShiftedFromToday(-10),
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MedicationsStrip", () => {
  it("lists a medication whose treatment ended as suspended, and reactivating it clears the end date", async () => {
    const patchBodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (
          String(input) === MEDICATIONS_URL &&
          init?.method === "PATCH" &&
          typeof init.body === "string"
        ) {
          patchBodies.push(JSON.parse(init.body));
          return jsonResponse({ data: {} });
        }
        return jsonResponse({ data: HISTORY });
      }),
    );
    const user = userEvent.setup();
    render(
      <MedicationsStrip
        patientId={PATIENT_ID}
        medications={[
          {
            id: "med-in-use",
            name: "Losartana Potássica 50 mg (comprimido)",
            dosage: null,
            frequency: null,
            stopsOn: null,
          },
        ]}
        status="loaded"
        onChanged={async () => {}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Suspensas" }));

    const reactivateButtons = await screen.findAllByRole("button", { name: /^Reativar/ });
    expect(reactivateButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Reativar Amoxicilina 500 mg (cápsula)",
      "Reativar Metformina 850 mg",
    ]);

    await user.click(screen.getByRole("button", { name: "Reativar Amoxicilina 500 mg (cápsula)" }));

    expect(patchBodies).toEqual([{ id: "med-expired", isActive: true, stoppedAt: null }]);
  });

  it("moves the focus into the new medication form and back to its button once saved (QA F20)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => jsonResponse({ data: {} })),
    );
    const user = userEvent.setup();
    render(
      <MedicationsStrip
        patientId={PATIENT_ID}
        medications={[]}
        status="loaded"
        onChanged={async () => {}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "+ Medicação" }));
    const name = screen.getByRole("combobox", { name: "Nome do medicamento em uso" });
    expect(document.activeElement).toBe(name);

    await user.type(name, "Losartana 50 mg");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await vi.waitFor(() => {
      expect(screen.queryByRole("combobox", { name: "Nome do medicamento em uso" })).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+ Medicação" }));
  });
});
