import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CopyForwardSource } from "@/lib/clinical/copy-forward";
import { createDraftStore } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { SignConfirmModal } from "./sign-confirm-modal";
import { emptyDraft } from "./soap-draft";
import { SoapEditor } from "./soap-editor";
import { SpecialtyCopyForwardStrip } from "./copy-forward-controls";

const SOURCE: CopyForwardSource = {
  sourceRecordId: "0193b7a4-0000-7000-8000-000000000001",
  signedAt: "2026-10-12T14:00:00.000Z",
  professionalName: "Dra. Helena Costa",
  specialtyNamePt: "Clínica Geral",
  sections: {
    subjective: "Dor lombar há três semanas.",
    assessment: { text: "Lombalgia mecânica.", primaryCid10Code: "M54.5", secondaryCid10Codes: [] },
    physicalExam: "Coluna sem deformidades.",
  },
};

const COPY_S = "Copiar da última consulta (12/10/2026) — S — Subjetivo";

function stubEmptyApis(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
  );
}

function renderEditor(source: CopyForwardSource | null): DraftStore {
  const store = createDraftStore(emptyDraft("CLINICA_GERAL"));
  render(
    <SoapEditor
      store={store}
      encounterId="0193b7a4-0000-7000-8000-0000000000e1"
      patientBirthDate="1980-05-10"
      patientSex="FEMALE"
      isSigned={false}
      draftUpdatedAt={null}
      copySource={source}
    />,
  );
  return store;
}

describe("copy-forward by section (spec 03, D7)", () => {
  beforeEach(() => {
    stubEmptyApis();
  });

  it("copies into an empty section at once and marks it 'Copiado — revise'", async () => {
    const user = userEvent.setup();
    const store = renderEditor(SOURCE);

    await user.click(screen.getByRole("button", { name: COPY_S }));

    expect(screen.getByRole("textbox", { name: "S — Subjetivo" })).toHaveProperty(
      "value",
      "Dor lombar há três semanas.",
    );
    expect(screen.getByText("Copiado — revise")).toBeDefined();
    expect(screen.getByText(/Dra\. Helena Costa/)).toBeDefined();
    expect(store.getSnapshot().copyForward).toMatchObject({
      sourceRecordId: SOURCE.sourceRecordId,
      sections: [{ key: "subjective", editedAfterCopy: false }],
    });
  });

  it("asks before touching written text: append, then replace", async () => {
    const user = userEvent.setup();
    const store = renderEditor(SOURCE);
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });
    await user.type(subjective, "Febre ontem.");

    await user.click(screen.getByRole("button", { name: COPY_S }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Acrescentar ao final" }),
    );
    expect(store.getSnapshot().subjective).toBe("Febre ontem.\nDor lombar há três semanas.");

    await user.click(screen.getByRole("button", { name: COPY_S }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Substituir" }),
    );
    expect(store.getSnapshot().subjective).toBe("Dor lombar há três semanas.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("copies the assessment with its CID", async () => {
    const user = userEvent.setup();
    const store = renderEditor(SOURCE);

    await user.click(
      screen.getByRole("button", {
        name: "Copiar da última consulta (12/10/2026) — A — Avaliação",
      }),
    );

    expect(store.getSnapshot()).toMatchObject({
      assessment: "Lombalgia mecânica.",
      primaryCid10Code: "M54.5",
    });
  });

  it("drops the badge once the doctor edits the copied section", async () => {
    const user = userEvent.setup();
    const store = renderEditor(SOURCE);
    await user.click(screen.getByRole("button", { name: COPY_S }));

    await user.type(screen.getByRole("textbox", { name: "S — Subjetivo" }), " Piora à noite.");

    expect(screen.queryByText("Copiado — revise")).toBeNull();
    expect(store.getSnapshot().copyForward?.sections).toEqual([
      expect.objectContaining({ key: "subjective", editedAfterCopy: true }),
    ]);
  });

  it("offers no copy without a signed consultation", () => {
    renderEditor(null);
    expect(screen.queryByRole("button", { name: /Copiar da última consulta/ })).toBeNull();
  });

  it("copies a specialty section the form declares", async () => {
    const user = userEvent.setup();
    const store = createDraftStore(emptyDraft("CLINICA_GERAL"));
    render(
      <SpecialtyCopyForwardStrip
        store={store}
        formKey="CLINICA_GERAL"
        source={SOURCE}
        disabled={false}
      />,
    );

    await user.click(
      screen.getByRole("button", {
        name: "Copiar da última consulta (12/10/2026) — Exame Físico Detalhado",
      }),
    );

    expect(store.getSnapshot().specialtyPayload).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: { physicalExam: "Coluna sem deformidades." },
    });
    expect(screen.getByText("Copiado — revise")).toBeDefined();
  });

  it("lists the copied sections not yet reviewed in the signature confirmation, without blocking it", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <SignConfirmModal
        isSigning={false}
        uneditedCopiedSections={["subjective", "physicalExam"]}
        onCancel={() => undefined}
        onConfirm={onConfirm}
      />,
    );

    const warning = screen.getByRole("note", {
      name: "Seções copiadas da última consulta sem revisão",
    });
    expect(
      within(warning)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["S — Subjetivo", "Exame Físico Detalhado"]);
    await user.click(screen.getByRole("button", { name: "Confirmar e assinar" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
