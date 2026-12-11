import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadOnlyChart } from "./read-only-chart";

const push = vi.fn<(href: string) => void>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
}));

const PATIENT_ID = "01a262fb-0000-7000-8000-000000000001";

const SUMMARY = {
  patient: {
    id: PATIENT_ID,
    displayName: "Maria da Silva",
    ageLabel: "36 anos",
    birthDate: "1990-03-02",
    biologicalSex: "FEMALE",
  },
  visit: null,
  medical: {
    lastVisit: null,
    lastVitals: [],
    activeProblems: [
      {
        id: "c1",
        codeSystem: "CID10",
        code: "I10",
        description: "Hipertensão arterial",
        onsetDate: null,
        notes: null,
      },
    ],
    currentMedications: [
      { id: "m1", name: "Losartana 50 mg", dosage: null, frequency: "1x ao dia", stopsOn: null },
    ],
    pendingResults: { awaitingResult: 0, awaitingReview: 0, recent: [] },
  },
  psychology: null,
};

/** The chart API: the summary answers 403 CHART_ACCESS_REASON_REQUIRED until a reason is posted. */
function stubChartApi(): { readonly grants: unknown[] } {
  const grants: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/chart-access") && init?.method === "POST") {
        grants.push(JSON.parse(String(init.body)));
        return Response.json(
          { data: { grantId: "g1", expiresAt: "2026-12-11T02:59:59.999Z" } },
          { status: 201 },
        );
      }
      if (url.pathname.endsWith("/summary")) {
        return grants.length === 0
          ? Response.json(
              { error: { code: "CHART_ACCESS_REASON_REQUIRED", message: "Informe o motivo." } },
              { status: 403 },
            )
          : Response.json({ data: SUMMARY });
      }
      if (url.pathname.endsWith("/observations")) {
        return Response.json({ data: { series: [] } });
      }
      return Response.json({ data: [] });
    }),
  );
  return { grants };
}

describe("ReadOnlyChart", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for a reason first, requires a description for 'Outro', then shows the chart without any edit action", async () => {
    const api = stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await user.click(within(dialog).getByRole("radio", { name: "Outro (descrever)" }));
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Descreva o motivo do acesso.");
    expect(api.grants).toEqual([]);

    await user.click(within(dialog).getByRole("radio", { name: "Continuidade do cuidado" }));
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));

    await screen.findByRole("heading", { name: "Maria da Silva" });
    expect(api.grants).toEqual([{ reasonCode: "CONTINUITY_OF_CARE", reasonNote: null }]);
    expect(screen.getByText(/Hipertensão arterial/)).toBeDefined();
    expect(screen.getByText(/Losartana 50 mg/)).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /Adicionar|Editar|Salvar|Assinar|Emitir/ }),
    ).toBeNull();
  });

  it("loads the evolution only when the doctor opens it", async () => {
    stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);
    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await user.click(within(dialog).getByRole("radio", { name: "Continuidade do cuidado" }));
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));
    await screen.findByRole("heading", { name: "Maria da Silva" });
    const requested = (): number =>
      vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith("/observations"))
        .length;
    expect(requested()).toBe(0);

    const toggle = screen.getByRole("button", { name: "Evolução" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText("Nenhuma observação registrada.")).toBeDefined();
    expect(requested()).toBe(1);
  });

  it("goes back to the queue when the professional gives no reason", async () => {
    stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await user.click(within(dialog).getByRole("button", { name: "Voltar" }));

    expect(push).toHaveBeenCalledWith("/atendimento");
  });
});
