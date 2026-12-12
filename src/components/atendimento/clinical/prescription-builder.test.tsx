import { useRef } from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PrescriptionBuilder } from "./prescription-builder";
import type { PostDocumentResult, PrescriptionBuilderHandle } from "./prescription-builder";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const PREVIOUS_ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000004";
const CLONAZEPAM = "Clonazepam 0,5 mg (comprimido)";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A prescription from an earlier encounter, as `GET /api/v1/documents?patientId=` serializes it. */
function previousPrescription() {
  return {
    id: "0193a1b2-0000-7000-8000-000000000010",
    encounterId: PREVIOUS_ENCOUNTER_ID,
    patientId: PATIENT_ID,
    professionalId: "0193a1b2-0000-7000-8000-000000000003",
    documentType: "PRESCRIPTION",
    verificationCode: "RX-7Q2M-9K4D",
    releasedForReception: true,
    pdfSha256: "a".repeat(64),
    issuedAt: "2026-11-10T12:30:00.000Z",
    revokedAt: null,
    revocationReason: null,
    payload: {
      schemaVersion: 1,
      title: "Receituário Médico",
      body: "Retorno em 30 dias.",
      releasedForReception: true,
      prescriptionCategory: "SIMPLE",
      items: [
        { medication: "Losartana Potássica 50 mg", dosage: "1 comprimido", frequency: "12/12h" },
        { medication: "Hidroclorotiazida 25 mg", dosage: "1 comprimido", frequency: "1x ao dia" },
      ],
    },
  };
}

/** A favorite medication (`PRESCRIPTION_ITEM`) as `GET /api/v1/templates` lists it. */
function favorite(item: Readonly<Record<string, unknown>>) {
  return {
    id: "0193a1b2-0000-7000-8000-000000000020",
    professionalId: "0193a1b2-0000-7000-8000-000000000003",
    category: "PRESCRIPTION_ITEM",
    scope: "PERSONAL",
    title: "Paracetamol — cefaleia",
    trigger: null,
    compatible: true,
    content: { item },
    isOwn: true,
    canEdit: true,
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "2026-11-01T12:00:00.000Z",
  };
}

interface FakeApi {
  /** Bodies of `POST /api/v1/templates`. */
  readonly savedTemplates: unknown[];
}

function fakeApi(
  patientDocuments: readonly unknown[],
  favorites: readonly unknown[] = [],
): FakeApi {
  const savedTemplates: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === `/api/v1/patients/${PATIENT_ID}/allergies`) {
        return jsonResponse({ data: [], patientReported: [] });
      }
      if (url === `/api/v1/documents?patientId=${PATIENT_ID}`) {
        return jsonResponse({ data: patientDocuments });
      }
      if (url === "/api/v1/templates?category=PRESCRIPTION_ITEM") {
        return jsonResponse({ data: favorites });
      }
      if (url === "/api/v1/templates" && init?.method === "POST") {
        const body: unknown = JSON.parse(String(init.body));
        savedTemplates.push(body);
        return jsonResponse({ data: favorite({ medication: "saved" }) }, 201);
      }
      return jsonResponse({ data: [] });
    }),
  );
  return { savedTemplates };
}

interface HarnessProps {
  readonly postPrescriptions?: (
    payload: Readonly<Record<string, unknown>>,
  ) => Promise<PostDocumentResult>;
  readonly onRepeatBody?: (body: string) => void;
  readonly onSuccess?: (message: string | null) => void;
}

/** A kit (`PRESCRIPTION` template) as the template strip hands it to the panel. */
const IVAS_KIT = {
  title: "IVAS adulto",
  prescriptionCategory: "SIMPLE",
  items: [
    {
      medication: "Amoxicilina 500 mg (cápsula)",
      frequency: "8/8h",
      duration: { kind: "DAYS", days: 7 },
    },
    { medication: "Dipirona Sódica 500 mg (comprimido)", frequency: "6/6h se dor ou febre" },
  ],
};

/** The builder inside a minimal stand-in for the documents panel's form, kit strip and submit button. */
function Harness({ postPrescriptions, onRepeatBody, onSuccess }: HarnessProps) {
  const builderRef = useRef<PrescriptionBuilderHandle>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void builderRef.current?.issue({ encounterId: ENCOUNTER_ID, patientId: PATIENT_ID });
      }}
    >
      <PrescriptionBuilder
        ref={builderRef}
        active
        encounterId={ENCOUNTER_ID}
        patientId={PATIENT_ID}
        postPrescriptions={postPrescriptions ?? (() => Promise.resolve({ ok: true }))}
        onIssued={() => Promise.resolve()}
        onCategoryChange={() => undefined}
        onRepeatBody={onRepeatBody ?? (() => undefined)}
        onError={() => undefined}
        onSuccess={onSuccess ?? (() => undefined)}
        onStatusChange={() => undefined}
      />
      <button type="button" onClick={() => builderRef.current?.applyTemplate(IVAS_KIT)}>
        Aplicar kit IVAS adulto
      </button>
      <button type="submit">Emitir</button>
    </form>
  );
}

function listItems(): HTMLElement[] {
  return within(screen.getByRole("list")).getAllByRole("listitem");
}

async function addMedication(
  user: ReturnType<typeof userEvent.setup>,
  medication: string,
): Promise<void> {
  const input = screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
  await user.clear(input);
  await user.type(input, medication);
  await user.click(screen.getByRole("button", { name: "+ Adicionar Medicamento" }));
}

describe("PrescriptionBuilder", () => {
  it("adds a medication to the list and removes it", async () => {
    const user = userEvent.setup();
    fakeApi([]);

    renderInClinic(<Harness />);
    await addMedication(user, "Loratadina 10 mg");

    screen.getByText("Medicamentos (1)");
    const list = screen.getByRole("list");
    within(list).getByText(/Loratadina 10 mg/);

    await user.click(within(list).getByRole("button", { name: "Remover" }));

    screen.getByText("Medicamentos (0)");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("repeats the last prescription from an earlier encounter", async () => {
    const user = userEvent.setup();
    fakeApi([previousPrescription()]);
    const onRepeatBody = vi.fn<(body: string) => void>();
    const onSuccess = vi.fn<(message: string | null) => void>();

    renderInClinic(<Harness onRepeatBody={onRepeatBody} onSuccess={onSuccess} />);
    await user.click(await screen.findByRole("button", { name: "Repetir Última Receita" }));

    screen.getByText("Medicamentos (2)");
    const list = screen.getByRole("list");
    within(list).getByText(/Losartana Potássica 50 mg/);
    within(list).getByText(/Hidroclorotiazida 25 mg/);
    expect(onRepeatBody).toHaveBeenCalledWith("Retorno em 30 dias.");
    expect(onSuccess).toHaveBeenLastCalledWith("Última receita repetida (2 medicamentos).");
  });

  it("repeats every prescription of the last grouped issuance, not only its RCE (review I5)", async () => {
    const user = userEvent.setup();
    const simple = previousPrescription();
    const controlled = {
      ...previousPrescription(),
      id: "0193a1b2-0000-7000-8000-000000000011",
      issuedAt: "2026-11-10T12:30:01.000Z",
      payload: {
        schemaVersion: 1,
        body: "",
        releasedForReception: true,
        prescriptionCategory: "CONTROLLED_SPECIAL",
        items: [{ medication: "Clonazepam 2 mg", dosage: "1 comprimido", frequency: "à noite" }],
      },
    };
    const olderEncounter = {
      ...previousPrescription(),
      id: "0193a1b2-0000-7000-8000-000000000012",
      encounterId: "0193a1b2-0000-7000-8000-000000000099",
      issuedAt: "2026-10-01T12:30:00.000Z",
      payload: { ...previousPrescription().payload, items: [{ medication: "Dipirona 500 mg" }] },
    };
    fakeApi([controlled, olderEncounter, simple]);
    const onRepeatBody = vi.fn<(body: string) => void>();
    const onSuccess = vi.fn<(message: string | null) => void>();

    renderInClinic(<Harness onRepeatBody={onRepeatBody} onSuccess={onSuccess} />);
    await user.click(await screen.findByRole("button", { name: "Repetir Última Receita" }));

    screen.getByText("Medicamentos (3)");
    const [first, second, third] = listItems();
    expect(first?.textContent).toContain("Losartana Potássica 50 mg");
    expect(second?.textContent).toContain("Hidroclorotiazida 25 mg");
    expect(third?.textContent).toContain("Clonazepam 2 mg");
    expect(onRepeatBody).toHaveBeenCalledWith("Retorno em 30 dias.");
    expect(onSuccess).toHaveBeenLastCalledWith("Última receita repetida (3 medicamentos).");
  });

  it("shows a B1 item as blocked in line, never sends it, and drops it once registered in the talonário", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    const message =
      "Clonazepam 0,5 mg (comprimido) pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.";
    const issued: Readonly<Record<string, unknown>>[] = [];
    const onSuccess = vi.fn<(message: string | null) => void>();

    renderInClinic(
      <Harness
        onSuccess={onSuccess}
        postPrescriptions={(payload) => {
          issued.push(payload);
          return Promise.resolve({ ok: true });
        }}
      />,
    );
    await addMedication(user, "Loratadina 10 mg");
    await addMedication(user, CLONAZEPAM);

    const alert = screen.getByRole("region", { name: "Receita bloqueada pela Portaria 344" });
    within(alert).getByText(message);
    screen.getByText("Será emitida 1 receita: Simples (1 item)");
    await user.click(screen.getByRole("button", { name: "Emitir" }));
    expect(issued).toEqual([]);

    await user.click(
      within(alert).getByRole("button", { name: "Registrar medicação prescrita em talonário" }),
    );

    await vi.waitFor(() => {
      expect(onSuccess).toHaveBeenLastCalledWith(
        "Medicação registrada na lista de medicações do paciente.",
      );
    });
    screen.getByText("Medicamentos (1)");
    expect(
      screen.queryByRole("region", { name: "Receita bloqueada pela Portaria 344" }),
    ).toBeNull();
  });

  it("adds a kit's items to the ones already written and updates the grouping summary", async () => {
    const user = userEvent.setup();
    fakeApi([]);

    renderInClinic(<Harness />);
    await addMedication(user, "Cloridrato de Sertralina 50 mg (comprimido)");
    screen.getByText("Será emitida 1 receita: Controle Especial (1 item)");

    await user.click(screen.getByRole("button", { name: "Aplicar kit IVAS adulto" }));

    screen.getByText("Medicamentos (3)");
    const [first, second, third] = listItems();
    expect(first?.textContent).toContain("1. Cloridrato de Sertralina 50 mg (comprimido)");
    expect(second?.textContent).toContain("2. Amoxicilina 500 mg (cápsula)");
    expect(third?.textContent).toContain("3. Dipirona Sódica 500 mg (comprimido)");
    screen.getByText(
      "Serão emitidas 2 receitas: Antimicrobiano (2 itens) · Controle Especial (1 item)",
    );
  });

  it("issues every item in one request; the server splits them by printed form", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    const issued: Readonly<Record<string, unknown>>[] = [];

    renderInClinic(
      <Harness
        postPrescriptions={(payload) => {
          issued.push(payload);
          return Promise.resolve({ ok: true });
        }}
      />,
    );
    await addMedication(user, "Loratadina 10 mg");
    await addMedication(user, "Cloridrato de Sertralina 50 mg (comprimido)");
    screen.getByText("Serão emitidas 2 receitas: Simples (1 item) · Controle Especial (1 item)");
    await user.click(screen.getByRole("button", { name: "Emitir" }));

    await vi.waitFor(() => {
      expect(issued).toHaveLength(1);
    });
    expect(issued[0]).toEqual({
      encounterId: ENCOUNTER_ID,
      patientId: PATIENT_ID,
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      items: [
        expect.objectContaining({ medication: "Loratadina 10 mg" }),
        expect.objectContaining({ medication: "Cloridrato de Sertralina 50 mg (comprimido)" }),
      ],
    });
  });

  it('edits an item\'s dose in place with "Atualizar item"', async () => {
    const user = userEvent.setup();
    fakeApi([]);

    renderInClinic(<Harness />);
    await addMedication(user, "Loratadina 10 mg");
    await addMedication(user, "Losartana Potássica 50 mg");
    await user.click(
      within(listItems()[0] ?? document.body).getByRole("button", { name: "Editar" }),
    );

    const dose = screen.getByRole("textbox", { name: "Dose" });
    await user.clear(dose);
    await user.type(dose, "2 comprimidos");
    await user.click(screen.getByRole("button", { name: "Atualizar item" }));

    screen.getByText("Medicamentos (2)");
    const [first, second] = listItems();
    expect(first?.textContent).toContain("1. Loratadina 10 mg — 2 comprimidos");
    expect(second?.textContent).toContain("2. Losartana Potássica 50 mg");
    screen.getByRole("button", { name: "+ Adicionar Medicamento" });
  });

  it("applies my favorite for the medication picked with Enter", async () => {
    const user = userEvent.setup();
    fakeApi(
      [],
      [
        favorite({
          medication: "Paracetamol 500 mg (comprimido)",
          catalogId: "med-paracetamol-500-comp",
          dosage: "2 comprimidos",
          route: "ORAL",
          frequency: "8/8h",
          duration: { kind: "DAYS", days: 3 },
          instructions: "Se cefaleia.",
        }),
      ],
    );

    renderInClinic(<Harness />);
    await user.type(
      screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      "Paracetamol 500",
    );
    await user.keyboard("{Enter}");

    expect(screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" })).toHaveProperty(
      "value",
      "Paracetamol 500 mg (comprimido)",
    );
    expect(screen.getByRole("textbox", { name: "Dose" })).toHaveProperty("value", "2 comprimidos");
    expect(screen.getByRole("combobox", { name: "Via de administração" })).toHaveProperty(
      "value",
      "ORAL",
    );
    expect(screen.getByRole("textbox", { name: "Frequência" })).toHaveProperty("value", "8/8h");
    expect(screen.getByRole("combobox", { name: "Duração" })).toHaveProperty("value", "DAYS");
    expect(screen.getByRole("spinbutton", { name: "Dias de tratamento" })).toHaveProperty(
      "value",
      "3",
    );
    expect(screen.getByRole("textbox", { name: "Orientações do medicamento" })).toHaveProperty(
      "value",
      "Se cefaleia.",
    );
  });

  it("falls back to the catalog's posology, structured, when there is no favorite", async () => {
    const user = userEvent.setup();
    fakeApi([]);

    renderInClinic(<Harness />);
    await user.type(
      screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      "Paracetamol 500",
    );
    await user.keyboard("{Enter}");

    expect(screen.getByRole("textbox", { name: "Dose" })).toHaveProperty("value", "1 comprimido");
    expect(screen.getByRole("combobox", { name: "Via de administração" })).toHaveProperty(
      "value",
      "ORAL",
    );
    expect(screen.getByRole("textbox", { name: "Frequência" })).toHaveProperty(
      "value",
      "6/6h se dor ou febre",
    );
    expect(screen.getByRole("combobox", { name: "Duração" })).toHaveProperty("value", "DAYS");
    expect(screen.getByRole("spinbutton", { name: "Dias de tratamento" })).toHaveProperty(
      "value",
      "5",
    );
  });

  it("saves the item being written as a favorite with the star", async () => {
    const user = userEvent.setup();
    const api = fakeApi([]);

    renderInClinic(<Harness />);
    await user.type(
      screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      "Loratadina 10 mg",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Via de administração" }),
      "Via oral",
    );
    await user.click(
      within(screen.getByRole("group", { name: "Atalhos de frequência" })).getByRole("button", {
        name: "1x ao dia",
      }),
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "Duração" }), "Uso contínuo");
    await user.click(screen.getByRole("button", { name: "Salvar como favorito" }));

    await screen.findByText("Favorito salvo: Loratadina 10 mg.");
    expect(api.savedTemplates).toEqual([
      {
        category: "PRESCRIPTION_ITEM",
        title: "Loratadina 10 mg",
        content: {
          item: {
            medication: "Loratadina 10 mg",
            route: "ORAL",
            frequency: "1x ao dia",
            duration: { kind: "CONTINUOUS" },
            addToActiveMedications: true,
          },
        },
      },
    ]);
  });

  it("loads the last prescription's items for editing", async () => {
    const user = userEvent.setup();
    fakeApi([previousPrescription()]);

    renderInClinic(<Harness />);
    await user.click(await screen.findByRole("button", { name: "Repetir Última Receita" }));
    await user.click(
      within(listItems()[1] ?? document.body).getByRole("button", { name: "Editar" }),
    );
    const dose = screen.getByRole("textbox", { name: "Dose" });
    await user.clear(dose);
    await user.type(dose, "Meio comprimido");
    await user.click(screen.getByRole("button", { name: "Atualizar item" }));

    const [first, second] = listItems();
    expect(first?.textContent).toContain("1. Losartana Potássica 50 mg — 1 comprimido");
    expect(second?.textContent).toContain("2. Hidroclorotiazida 25 mg — Meio comprimido");
  });

  it("issues with Ctrl+Enter, sending the structured posology", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    const issued: Readonly<Record<string, unknown>>[] = [];
    const postPrescriptions = (
      payload: Readonly<Record<string, unknown>>,
    ): Promise<PostDocumentResult> => {
      issued.push(payload);
      return Promise.resolve({ ok: true });
    };

    renderInClinic(<Harness postPrescriptions={postPrescriptions} />);
    await user.type(
      screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      "Paracetamol 500",
    );
    await user.keyboard("{Enter}");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await vi.waitFor(() => {
      expect(issued).toHaveLength(1);
    });
    expect(issued[0]).toMatchObject({
      items: [
        {
          medication: "Paracetamol 500 mg (comprimido)",
          catalogId: "med-paracetamol-500-comp",
          route: "ORAL",
          duration: { kind: "DAYS", days: 5 },
          addToActiveMedications: true,
        },
      ],
    });
  });

  it("leaves Ctrl+Shift+Enter to the close shortcut: it neither issues nor stops the event", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    const issued: Readonly<Record<string, unknown>>[] = [];
    const postPrescriptions = (
      payload: Readonly<Record<string, unknown>>,
    ): Promise<PostDocumentResult> => {
      issued.push(payload);
      return Promise.resolve({ ok: true });
    };
    const seenByWindow: boolean[] = [];
    const listener = (event: KeyboardEvent): void => {
      if (event.key === "Enter" && event.shiftKey) {
        seenByWindow.push(event.defaultPrevented);
      }
    };
    window.addEventListener("keydown", listener);

    try {
      renderInClinic(<Harness postPrescriptions={postPrescriptions} />);
      await user.type(
        screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
        "Paracetamol 500",
      );
      await user.keyboard("{Enter}");
      await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

      expect(seenByWindow).toEqual([false]);
      expect(issued).toHaveLength(0);
    } finally {
      window.removeEventListener("keydown", listener);
    }
  });
});
