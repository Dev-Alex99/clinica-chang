import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { AllergiesBanner } from "./allergies-banner";

const PATIENT_ID = "3f1c6a52-6f0e-4d7b-9a51-0d6c1f8e2b47";
const ALLERGIES_URL = `/api/v1/patients/${PATIENT_ID}/allergies`;

interface FakeAllergy {
  readonly id: string;
  readonly category: string;
  readonly substance: string;
  readonly reaction: string | null;
  readonly severity: string;
  readonly status: string;
  readonly verification: string;
}

const newAllergySchema = z.object({
  category: z.string(),
  substance: z.string(),
  reaction: z.string().nullable(),
  severity: z.string(),
  status: z.string(),
  verification: z.string(),
});

const statusChangeSchema = z.object({ id: z.string(), status: z.string() });

const reviewSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("CONFIRMED"), allergies: z.array(newAllergySchema) }),
  z.object({ outcome: z.literal("DISMISSED"), reason: z.string() }),
]);

interface FakeReport {
  readonly id: string;
  readonly reportedText: string;
}

function reviewUrl(reportId: string): string {
  return `/api/v1/patients/${PATIENT_ID}/allergy-reports/${reportId}/review`;
}

function allergy(
  id: string,
  substance: string,
  severity: string,
  status = "ACTIVE",
  verification = "CONFIRMED",
): FakeAllergy {
  return { id, category: "MEDICATION", substance, reaction: null, severity, status, verification };
}

function toDto(item: FakeAllergy) {
  return {
    ...item,
    patientId: PATIENT_ID,
    recordedAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
    recordedByProfessional: { id: "prof-1", fullName: "Dra. Teste" },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * In-memory stand-in for `/api/v1/patients/:id/allergies`, installed as the global `fetch`.
 * Returns the request bodies the component sent so tests can assert on the API contract.
 */
function fakeAllergiesApi(
  initial: readonly FakeAllergy[],
  initialReports: readonly FakeReport[] = [],
) {
  const stored: FakeAllergy[] = [...initial];
  let reports: FakeReport[] = [...initialReports];
  const postedBodies: unknown[] = [];
  const reviewBodies: unknown[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const report = reports.find((item) => String(input) === reviewUrl(item.id));
    if (report !== undefined && init?.method === "POST" && typeof init.body === "string") {
      const body: unknown = JSON.parse(init.body);
      reviewBodies.push(body);
      const review = reviewSchema.parse(body);
      if (review.outcome === "CONFIRMED") {
        review.allergies.forEach((created) =>
          stored.push({ id: `new-${stored.length}`, ...created }),
        );
      }
      reports = reports.filter((item) => item.id !== report.id);
      return jsonResponse({
        data: { id: report.id, status: review.outcome, confirmedAllergyIds: [] },
      });
    }
    if (String(input) !== ALLERGIES_URL) {
      return jsonResponse({ error: { message: "Not found" } }, 404);
    }
    if (init?.method === "POST" && typeof init.body === "string") {
      const body: unknown = JSON.parse(init.body);
      postedBodies.push(body);
      const created = newAllergySchema.parse(body);
      stored.push({ id: `new-${stored.length}`, ...created });
      return jsonResponse({ data: null }, 201);
    }
    if (init?.method === "PATCH" && typeof init.body === "string") {
      const change = statusChangeSchema.parse(JSON.parse(init.body));
      const index = stored.findIndex((item) => item.id === change.id);
      const current = stored[index];
      if (current === undefined) {
        return jsonResponse({ error: { message: "Not found" } }, 404);
      }
      stored[index] = { ...current, status: change.status };
      return jsonResponse({ data: null });
    }
    return jsonResponse({
      data: stored.map(toDto),
      patientReported: reports.map((item) => ({
        ...item,
        patientId: PATIENT_ID,
        source: "ONBOARDING",
        reportedAt: "2026-12-09T15:00:00.000Z",
      })),
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { postedBodies, reviewBodies };
}

describe("AllergiesBanner", () => {
  it("shows every active allergy with its severity in pt-BR", async () => {
    fakeAllergiesApi([
      allergy("a1", "Dipirona", "LIFE_THREATENING"),
      allergy("a2", "Penicilina", "MILD"),
      allergy("a3", "Látex", "SEVERE", "RESOLVED"),
    ]);

    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const banner = screen.getByRole("region", { name: "Alergias do paciente" });
    await within(banner).findByText("Dipirona · Risco de Vida");
    within(banner).getByText("Penicilina · Leve");
    expect(within(banner).queryByText(/Látex/)).toBeNull();
  });

  it("in reading mode shows the same chips and the patient's reports, with no action", async () => {
    fakeAllergiesApi(
      [allergy("a1", "Dipirona", "SEVERE"), allergy("a2", "Látex", "MILD", "RESOLVED")],
      [{ id: "r1", reportedText: "Camarão" }],
    );

    render(<AllergiesBanner patientId={PATIENT_ID} embedded readOnly />);

    const banner = screen.getByRole("region", { name: "Alergias do paciente" });
    await within(banner).findByText("Dipirona · Grave");
    within(banner).getByText("Camarão · relatada pelo paciente, não verificada");
    expect(within(banner).queryByRole("button")).toBeNull();
    expect(within(banner).queryByText(/Látex|Inativas/)).toBeNull();
    await expectNoSeriousAxeViolations(banner);
  });

  it("in reading mode says the allergies are not verified when they fail to load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => jsonResponse({ error: { message: "Falhou" } }, 500)),
    );

    render(<AllergiesBanner patientId={PATIENT_ID} embedded readOnly />);

    const banner = screen.getByRole("region", { name: "Alergias do paciente" });
    await within(banner).findByText(/Não verificadas/);
    expect(
      within(banner)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Tentar novamente"]);
    expect(within(banner).queryByText("Sem alergias ativas")).toBeNull();
  });

  it("lets the doctor record a catalog allergy using only the keyboard", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);
    await screen.findByText("Sem alergias ativas");

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+ Alergia" }));
    await user.keyboard("{Enter}");

    const substance = screen.getByRole("combobox", { name: "Substância alérgica" });
    await user.type(substance, "Penicil");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(substance).toHaveProperty("value", "Penicilina");

    await user.selectOptions(screen.getByRole("combobox", { name: "Gravidade" }), "Grave");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await screen.findByText("Penicilina · Grave (Exantema maculopapular / Urticária)");
    expect(api.postedBodies).toEqual([
      {
        category: "MEDICATION",
        substance: "Penicilina",
        severity: "SEVERE",
        reaction: "Exantema maculopapular / Urticária",
        status: "ACTIVE",
        verification: "CONFIRMED",
      },
    ]);
  });

  it("moves the focus into the new allergy form and back to its button when it closes (QA F20)", async () => {
    const user = userEvent.setup();
    fakeAllergiesApi([]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);
    await screen.findByText("Sem alergias ativas");

    await user.click(screen.getByRole("button", { name: "+ Alergia" }));
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Substância alérgica" }),
    );

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("combobox", { name: "Substância alérgica" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+ Alergia" }));
  });

  it("closes the new allergy form on Escape and gives the focus back to its button (08/05, D18)", async () => {
    const user = userEvent.setup();
    fakeAllergiesApi([]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);
    await screen.findByText("Sem alergias ativas");

    await user.click(screen.getByRole("button", { name: "+ Alergia" }));
    await user.keyboard("Dip");
    const substance = screen.getByRole("combobox", { name: "Substância alérgica" });
    expect(substance.getAttribute("aria-expanded")).toBe("true");

    // The first Escape closes the suggestion list only; the next one closes the form.
    await user.keyboard("{Escape}");
    expect(substance.getAttribute("aria-expanded")).toBe("false");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("combobox", { name: "Substância alérgica" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+ Alergia" }));
  });

  it("names the missing substance in pt-BR instead of the browser's bubble", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);
    await screen.findByText("Sem alergias ativas");

    await user.click(screen.getByRole("button", { name: "+ Alergia" }));
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    const substance = screen.getByRole("combobox", { name: "Substância alérgica" });
    expect(substance.closest("form")?.noValidate).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Preencha este campo.");
    expect(api.postedBodies).toEqual([]);
  });

  it("tells a suspected allergy apart from a confirmed one and records a suspected insect allergy", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([
      allergy("a1", "Dipirona", "SEVERE"),
      allergy("a2", "Amoxicilina", "MODERATE", "ACTIVE", "SUSPECTED"),
    ]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const banner = screen.getByRole("region", { name: "Alergias do paciente" });
    await within(banner).findByText("Amoxicilina · Moderada · Suspeita");
    within(banner).getByText("Dipirona · Grave");

    await user.click(screen.getByRole("button", { name: "+ Alergia" }));
    await user.type(
      screen.getByRole("combobox", { name: "Substância alérgica" }),
      "Veneno de abelha",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Categoria" }),
      "Insetos (himenópteros)",
    );
    await user.click(screen.getByRole("radio", { name: "Suspeita" }));
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await within(banner).findByText("Veneno de abelha · Moderada · Suspeita");
    expect(api.postedBodies).toEqual([
      {
        category: "INSECT",
        substance: "Veneno de abelha",
        severity: "MODERATE",
        reaction: null,
        status: "ACTIVE",
        verification: "SUSPECTED",
      },
    ]);
  });

  it("deactivates an allergy from its action menu, only after the doctor confirms", async () => {
    const user = userEvent.setup();
    fakeAllergiesApi([allergy("a1", "Dipirona", "SEVERE")]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    // No bare "×" on the chip: deactivating lives in the allergy's menu (spec 05, D4).
    const menu = await screen.findByRole("button", { name: "Ações da alergia a Dipirona" });
    expect(screen.queryByRole("button", { name: "Desativar alergia a Dipirona" })).toBeNull();
    await user.click(menu);
    await user.click(screen.getByRole("menuitem", { name: "Desativar alergia", hidden: true }));
    const dialog = screen.getByRole("dialog", { name: "Desativar alergia?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    screen.getByText("Dipirona · Grave");

    await user.click(screen.getByRole("button", { name: "Ações da alergia a Dipirona" }));
    await user.click(screen.getByRole("menuitem", { name: "Desativar alergia", hidden: true }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Desativar alergia?" })).getByRole("button", {
        name: "Desativar alergia",
      }),
    );

    await screen.findByText("Sem alergias ativas");
    await user.click(screen.getByRole("button", { name: "Inativas (1)" }));
    screen.getByRole("button", { name: "Reativar" });
  });

  it("lists the patient's unverified reports apart from the confirmed allergies", async () => {
    fakeAllergiesApi(
      [allergy("a1", "Penicilina", "MILD")],
      [{ id: "r1", reportedText: "Dipirona e pólen" }],
    );
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const reported = await screen.findByRole("group", {
      name: "Relatadas pelo paciente — não verificadas",
    });
    within(reported).getByText("Dipirona e pólen");
    expect(within(reported).queryByText(/Penicilina/)).toBeNull();
    expect(
      within(screen.getByText("Penicilina · Leve").parentElement!).queryByText(/Dipirona/),
    ).toBeNull();
  });

  it("registers a reported allergy from the prefilled form and confirms the report", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([], [{ id: "r1", reportedText: "Dipirona e pólen" }]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const reported = await screen.findByRole("group", {
      name: "Relatadas pelo paciente — não verificadas",
    });
    await user.click(within(reported).getByRole("button", { name: "Registrar alergia" }));

    const substance = screen.getByRole("combobox", { name: "Substância alérgica" });
    expect(substance).toHaveProperty("value", "Dipirona e pólen");
    await user.clear(substance);
    await user.type(substance, "Dipirona");
    await user.selectOptions(screen.getByRole("combobox", { name: "Gravidade" }), "Grave");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await screen.findByText("Dipirona · Grave");
    expect(
      screen.queryByRole("group", { name: "Relatadas pelo paciente — não verificadas" }),
    ).toBeNull();
    expect(api.postedBodies).toEqual([]);
    expect(api.reviewBodies).toEqual([
      {
        outcome: "CONFIRMED",
        allergies: [
          {
            category: "MEDICATION",
            substance: "Dipirona",
            severity: "SEVERE",
            reaction: null,
            status: "ACTIVE",
            verification: "CONFIRMED",
          },
        ],
      },
    ]);
  });

  it("confirms one report as two allergies in a single request", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([], [{ id: "r1", reportedText: "Dipirona e pólen" }]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const reported = await screen.findByRole("group", {
      name: "Relatadas pelo paciente — não verificadas",
    });
    await user.click(within(reported).getByRole("button", { name: "Registrar alergia" }));

    const first = screen.getByRole("group", { name: "Alergia 1" });
    const firstSubstance = within(first).getByRole("combobox", { name: "Substância alérgica" });
    await user.clear(firstSubstance);
    await user.type(firstSubstance, "Dipirona");
    await user.selectOptions(within(first).getByRole("combobox", { name: "Gravidade" }), "Grave");

    await user.click(screen.getByRole("button", { name: "+ Adicionar outra alergia" }));
    const second = screen.getByRole("group", { name: "Alergia 2" });
    await user.type(
      within(second).getByRole("combobox", { name: "Substância alérgica" }),
      "Pólen de gramíneas",
    );
    await user.selectOptions(
      within(second).getByRole("combobox", { name: "Categoria" }),
      "Ambiental",
    );
    await user.selectOptions(within(second).getByRole("combobox", { name: "Gravidade" }), "Leve");
    await user.type(within(second).getByRole("textbox", { name: "Reação Observada" }), "Rinite");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await screen.findByText("Dipirona · Grave");
    screen.getByText("Pólen de gramíneas · Leve (Rinite)");
    expect(
      screen.queryByRole("group", { name: "Relatadas pelo paciente — não verificadas" }),
    ).toBeNull();
    expect(api.postedBodies).toEqual([]);
    expect(api.reviewBodies).toEqual([
      {
        outcome: "CONFIRMED",
        allergies: [
          {
            category: "MEDICATION",
            substance: "Dipirona",
            severity: "SEVERE",
            reaction: null,
            status: "ACTIVE",
            verification: "CONFIRMED",
          },
          {
            category: "ENVIRONMENTAL",
            substance: "Pólen de gramíneas",
            severity: "MILD",
            reaction: "Rinite",
            status: "ACTIVE",
            verification: "CONFIRMED",
          },
        ],
      },
    ]);
  });

  it("drops an extra allergy row before confirming", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([], [{ id: "r1", reportedText: "Dipirona" }]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const reported = await screen.findByRole("group", {
      name: "Relatadas pelo paciente — não verificadas",
    });
    await user.click(within(reported).getByRole("button", { name: "Registrar alergia" }));
    await user.click(screen.getByRole("button", { name: "+ Adicionar outra alergia" }));
    await user.click(screen.getByRole("button", { name: "Remover alergia 2" }));
    expect(screen.queryByRole("group", { name: "Alergia 2" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await screen.findByText("Dipirona · Moderada");
    expect(api.reviewBodies).toEqual([
      {
        outcome: "CONFIRMED",
        allergies: [
          {
            category: "MEDICATION",
            substance: "Dipirona",
            severity: "MODERATE",
            reaction: null,
            status: "ACTIVE",
            verification: "CONFIRMED",
          },
        ],
      },
    ]);
  });

  it("dismisses a reported allergy only once the doctor gives a reason", async () => {
    const user = userEvent.setup();
    const api = fakeAllergiesApi([], [{ id: "r1", reportedText: "Camarão" }]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const reported = await screen.findByRole("group", {
      name: "Relatadas pelo paciente — não verificadas",
    });
    await user.click(within(reported).getByRole("button", { name: "Descartar" }));

    const dialog = screen.getByRole("dialog", { name: "Descartar alergia relatada?" });
    await user.click(within(dialog).getByRole("button", { name: "Descartar relato" }));
    within(dialog).getByText("Informe o motivo do descarte (mínimo de 5 caracteres).");
    expect(api.reviewBodies).toEqual([]);

    await user.type(
      within(dialog).getByRole("textbox", { name: "Motivo do descarte" }),
      "Paciente nega alergia na consulta.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Descartar relato" }));

    await screen.findByText("Sem alergias ativas");
    expect(
      screen.queryByRole("group", { name: "Relatadas pelo paciente — não verificadas" }),
    ).toBeNull();
    expect(api.reviewBodies).toEqual([
      { outcome: "DISMISSED", reason: "Paciente nega alergia na consulta." },
    ]);
  });
});
