import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
}

const newAllergySchema = z.object({
  category: z.string(),
  substance: z.string(),
  reaction: z.string().nullable(),
  severity: z.string(),
  status: z.string(),
});

const statusChangeSchema = z.object({ id: z.string(), status: z.string() });

function allergy(
  id: string,
  substance: string,
  severity: string,
  status = "ACTIVE",
): FakeAllergy {
  return { id, category: "MEDICATION", substance, reaction: null, severity, status };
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
function fakeAllergiesApi(initial: readonly FakeAllergy[]) {
  const stored: FakeAllergy[] = [...initial];
  const postedBodies: unknown[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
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
    return jsonResponse({ data: stored.map(toDto) });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { postedBodies };
}

describe("AllergiesBanner", () => {
  it("shows every active allergy with its severity in pt-BR", async () => {
    fakeAllergiesApi([
      allergy("a1", "Dipirona", "LIFE_THREATENING"),
      allergy("a2", "Penicilina", "MILD"),
      allergy("a3", "Látex", "SEVERE", "RESOLVED"),
    ]);

    render(<AllergiesBanner patientId={PATIENT_ID} />);

    const banner = screen.getByRole("region", { name: "Alertas de Alergias do Paciente" });
    await within(banner).findByText("Dipirona · Risco de Vida");
    within(banner).getByText("Penicilina · Leve");
    expect(within(banner).queryByText(/Látex/)).toBeNull();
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
      },
    ]);
  });

  it("deactivates an allergy only after the doctor confirms", async () => {
    const user = userEvent.setup();
    fakeAllergiesApi([allergy("a1", "Dipirona", "SEVERE")]);
    render(<AllergiesBanner patientId={PATIENT_ID} />);

    await user.click(await screen.findByRole("button", { name: "Desativar alergia a Dipirona" }));
    const dialog = screen.getByRole("dialog", { name: "Desativar alergia?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    screen.getByText("Dipirona · Grave");

    await user.click(screen.getByRole("button", { name: "Desativar alergia a Dipirona" }));
    await user.click(screen.getByRole("button", { name: "Desativar alergia" }));

    await screen.findByText("Sem alergias ativas");
    await user.click(screen.getByRole("button", { name: "Inativas (1)" }));
    screen.getByRole("button", { name: "Reativar" });
  });
});
