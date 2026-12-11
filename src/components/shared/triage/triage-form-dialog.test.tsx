import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TriageFormDialog } from "./triage-form-dialog";

const ENCOUNTER_ID = "0193a6f2-5b1e-7c3d-9e4f-1a2b3c4d5e6f";
const TRIAGE_URL = `/api/v1/encounters/${ENCOUNTER_ID}/triage`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function savedTriage(body: unknown) {
  const parsed = typeof body === "string" ? (JSON.parse(body) as unknown) : {};
  return {
    id: "0193a6f2-0000-7000-8000-000000000001",
    encounterId: ENCOUNTER_ID,
    chiefComplaint: "Febre",
    recordedAt: "2026-12-10T12:12:00.000Z",
    recordedByName: "Maria Souza",
    updatedAt: "2026-12-10T12:12:00.000Z",
    lockedAt: null,
    vitalSigns:
      typeof parsed === "object" && parsed !== null && "vitalSigns" in parsed
        ? parsed.vitalSigns
        : {},
    flags: [],
  };
}

function fakeTriageApi(asksHeadCircumference: boolean, existing: unknown = null) {
  const puts: unknown[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input) !== TRIAGE_URL) {
      return jsonResponse({ error: { message: "not found" } }, 404);
    }
    if (init?.method === "PUT") {
      const body: unknown = JSON.parse(String(init.body));
      puts.push(body);
      return jsonResponse({ data: savedTriage(init.body) });
    }
    return jsonResponse({ data: { triage: existing, asksHeadCircumference } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return puts;
}

describe("TriageFormDialog (spec 03, D3)", () => {
  it("is filled with Tab alone and saved with Ctrl+Enter, without the mouse", async () => {
    const puts = fakeTriageApi(false);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <TriageFormDialog
        encounterId={ENCOUNTER_ID}
        patientDisplayName="João Pereira"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    const complaint = await screen.findByRole("textbox", {
      name: "Motivo da consulta (relato na recepção)",
    });
    expect(document.activeElement).toBe(complaint);
    await user.keyboard("Febre há 2 dias");
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "PA Sistólica (mmHg)" }),
    );
    await user.keyboard("150");
    await user.tab();
    await user.keyboard("95");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "FC (bpm)" }));
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Temp. (°C)" }));
    await user.keyboard("38,2");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(puts).toEqual([
      {
        chiefComplaint: "Febre há 2 dias",
        vitalSigns: { bpSystolic: 150, bpDiastolic: 95, temperatureC: 38.2 },
      },
    ]);
    for (const field of screen.getAllByRole("textbox").slice(1)) {
      expect(field.getAttribute("inputmode")).toBe("decimal");
    }
    expect(screen.queryByRole("textbox", { name: "Perímetro cefálico (cm)" })).toBeNull();
  });

  it("asks head circumference only for a patient under two, and refuses a value out of range", async () => {
    const puts = fakeTriageApi(true);
    const user = userEvent.setup();
    render(
      <TriageFormDialog
        encounterId={ENCOUNTER_ID}
        patientDisplayName="Bebê Lima"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await screen.findByRole("textbox", { name: "Perímetro cefálico (cm)" });
    await user.keyboard("Tosse");
    await user.type(screen.getByRole("textbox", { name: "SpO2 (%)" }), "130");
    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(
      await screen.findByText("SpO2 (%): informe um número inteiro entre 50 e 100."),
    ).toBeDefined();
    expect(puts).toEqual([]);
  });

  it("sends the whole form, so a value cleared from a saved triage is removed", async () => {
    const puts = fakeTriageApi(false, {
      ...savedTriage(JSON.stringify({ vitalSigns: { bpSystolic: 120, heartRate: 80 } })),
      chiefComplaint: "Cefaleia",
    });
    const user = userEvent.setup();
    render(
      <TriageFormDialog
        encounterId={ENCOUNTER_ID}
        patientDisplayName="Ana"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const heartRate = screen.getByRole("textbox", { name: "FC (bpm)" });
    await vi.waitFor(() => expect(heartRate).toHaveProperty("value", "80"));
    await user.clear(heartRate);
    await user.keyboard("{Control>}{Enter}{/Control}");

    await vi.waitFor(() =>
      expect(puts).toEqual([{ chiefComplaint: "Cefaleia", vitalSigns: { bpSystolic: 120 } }]),
    );
  });
});
