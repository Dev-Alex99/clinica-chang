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

function fakeApi(patientDocuments: readonly unknown[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === `/api/v1/patients/${PATIENT_ID}/allergies`) {
        return jsonResponse({ data: [], patientReported: [] });
      }
      if (url === `/api/v1/documents?patientId=${PATIENT_ID}`) {
        return jsonResponse({ data: patientDocuments });
      }
      return jsonResponse({ data: [] });
    }),
  );
}

interface HarnessProps {
  readonly postDocument?: (payload: Readonly<Record<string, unknown>>) => Promise<PostDocumentResult>;
  readonly onRepeatBody?: (body: string) => void;
  readonly onSuccess?: (message: string | null) => void;
}

/** The builder inside a minimal stand-in for the documents panel's form and submit button. */
function Harness({ postDocument, onRepeatBody, onSuccess }: HarnessProps) {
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
        postDocument={postDocument ?? (() => Promise.resolve({ ok: true }))}
        onIssued={() => Promise.resolve()}
        onCategoryChange={() => undefined}
        onRepeatBody={onRepeatBody ?? (() => undefined)}
        onError={() => undefined}
        onSuccess={onSuccess ?? (() => undefined)}
        onStatusChange={() => undefined}
      />
      <button type="submit">Emitir</button>
    </form>
  );
}

async function addMedication(user: ReturnType<typeof userEvent.setup>, medication: string): Promise<void> {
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

  it("shows a B1 item as blocked with the Portaria 344 message", async () => {
    const user = userEvent.setup();
    fakeApi([]);
    const message =
      "Clonazepam 0,5 mg (comprimido) pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.";
    const issued: Readonly<Record<string, unknown>>[] = [];
    const postDocument = (payload: Readonly<Record<string, unknown>>): Promise<PostDocumentResult> => {
      issued.push(payload);
      return Promise.resolve({
        ok: false,
        status: 422,
        json: {
          error: {
            code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
            message,
            blockedItems: [
              { itemIndex: 0, medication: CLONAZEPAM, list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" },
            ],
          },
        },
      });
    };

    renderInClinic(<Harness postDocument={postDocument} />);
    await addMedication(user, CLONAZEPAM);
    await screen.findByText("Medicamentos (1)");
    await user.click(screen.getByRole("button", { name: "Emitir" }));

    const alert = await screen.findByRole("alert", { name: "Receita bloqueada pela Portaria 344" });
    within(alert).getByText(message);
    expect(issued).toHaveLength(1);
    expect(issued[0]).toMatchObject({
      encounterId: ENCOUNTER_ID,
      items: [{ medication: CLONAZEPAM }],
    });
  });
});
