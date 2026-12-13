import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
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
    pendingResults: {
      awaitingResult: 0,
      awaitingReview: 1,
      recent: [
        {
          examOrderId: "e1",
          examName: "Potássio sérico",
          status: "RESULT_RECEIVED",
          resultDate: "2026-12-01",
          abnormalValues: true,
          criticalValues: true,
        },
      ],
    },
  },
  psychology: null,
};

const PSYCHOLOGY_SUMMARY = { ...SUMMARY, medical: null, psychology: { lastOwnSessionDate: null } };

const ALLERGIES = {
  data: [
    {
      id: "a1",
      patientId: PATIENT_ID,
      category: "MEDICATION",
      substance: "Dipirona",
      reaction: "Urticária",
      severity: "SEVERE",
      status: "ACTIVE",
      verification: "CONFIRMED",
      recordedAt: "2026-01-01T12:00:00.000Z",
      updatedAt: "2026-01-01T12:00:00.000Z",
    },
  ],
  patientReported: [],
};

interface ChartApiOptions {
  /** Today's encounter with this professional: the chart opens without a reason. */
  readonly assignedEncounter?: boolean;
  readonly summary?: unknown;
  readonly allergiesFail?: boolean;
  readonly sessions?: readonly unknown[];
}

/**
 * The chart API: without today's encounter, the access status is NONE and the summary answers 403
 * CHART_ACCESS_REASON_REQUIRED until a reason is posted.
 */
function stubChartApi(options: ChartApiOptions = {}): { readonly grants: unknown[] } {
  const grants: unknown[] = [];
  const hasAccess = (): boolean => options.assignedEncounter === true || grants.length > 0;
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
      if (url.pathname.endsWith("/chart-access")) {
        return Response.json({
          data:
            options.assignedEncounter === true
              ? { basis: "ASSIGNED_ENCOUNTER", encounterId: "enc-1" }
              : grants.length > 0
                ? { basis: "GRANT", grantId: "g1" }
                : { basis: "NONE" },
        });
      }
      if (url.pathname.endsWith("/summary")) {
        return !hasAccess()
          ? Response.json(
              { error: { code: "CHART_ACCESS_REASON_REQUIRED", message: "Informe o motivo." } },
              { status: 403 },
            )
          : Response.json({ data: options.summary ?? SUMMARY });
      }
      if (url.pathname.endsWith("/allergies")) {
        return options.allergiesFail === true
          ? Response.json({ error: { code: "INTERNAL", message: "Falha." } }, { status: 500 })
          : Response.json(ALLERGIES);
      }
      if (url.pathname.endsWith("/psychology-records")) {
        return Response.json({ data: options.sessions ?? [] });
      }
      if (url.pathname.endsWith("/observations")) {
        return Response.json({ data: { series: [] } });
      }
      return Response.json({ data: [] });
    }),
  );
  return { grants };
}

function requestedPaths(): readonly string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), "http://localhost").pathname);
}

async function openWithReason(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
  await user.click(within(dialog).getByRole("radio", { name: "Continuidade do cuidado" }));
  await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));
  await screen.findByRole("heading", { level: 1, name: "Maria da Silva" });
}

describe("ReadOnlyChart", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks the 'Outro' description invalid only after the professional tries to open the chart", async () => {
    const api = stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await user.click(within(dialog).getByRole("radio", { name: "Outro (descrever)" }));
    const description = within(dialog).getByRole("textbox", { name: "Descrição do motivo" });
    expect(description.getAttribute("aria-invalid")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));

    expect(description.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(dialog).getByText("Descreva o motivo do acesso.").closest("[id]")?.id ?? "",
    ).not.toBe("");
    expect(description.getAttribute("aria-describedby")).toContain(
      within(dialog).getByText("Descreva o motivo do acesso.").closest("[id]")?.id ?? "missing",
    );
    expect(api.grants).toEqual([]);

    await user.type(description, "Laudo para perícia");
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));
    await screen.findByRole("heading", { level: 1, name: "Maria da Silva" });
    expect(api.grants).toEqual([{ reasonCode: "OTHER", reasonNote: "Laudo para perícia" }]);
  });

  it("asks for a reason when none is chosen", async () => {
    const api = stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));

    expect(within(dialog).getByRole("group", { name: "Motivo" }).textContent).toContain(
      "Selecione o motivo do acesso.",
    );
    expect(api.grants).toEqual([]);
  });

  it("has no serious or critical axe violations in the reason dialog, also with its errors shown", async () => {
    stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    const dialog = await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    await expectNoSeriousAxeViolations(dialog);
    await user.click(within(dialog).getByRole("radio", { name: "Outro (descrever)" }));
    await user.click(within(dialog).getByRole("button", { name: "Abrir prontuário" }));
    await expectNoSeriousAxeViolations(dialog);
  });

  it("shows the summary, allergies and critical results read-only, marked 'Somente leitura', without any edit action", async () => {
    const api = stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);
    await openWithReason(user);

    expect(api.grants).toEqual([{ reasonCode: "CONTINUITY_OF_CARE", reasonNote: null }]);
    expect(screen.getByText("Somente leitura")).toBeDefined();
    const allergies = await screen.findByRole("region", { name: "Alergias do paciente" });
    expect(within(allergies).getByText(/Dipirona · Grave/)).toBeDefined();
    expect(
      within(screen.getByRole("region", { name: "Resultados com valor crítico" })).getByText(
        /Potássio sérico/,
      ),
    ).toBeDefined();
    expect(screen.getByText(/Hipertensão arterial/)).toBeDefined();
    expect(screen.getByText(/Losartana 50 mg/)).toBeDefined();
    expect(
      screen.queryByRole("button", {
        name: /Adicionar|Editar|Salvar|Assinar|Emitir|Alergia|Desativar|Ações/,
      }),
    ).toBeNull();
  });

  it("says the allergies are not verified when they fail to load", async () => {
    stubChartApi({ allergiesFail: true });
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);
    await openWithReason(user);

    const allergies = await screen.findByRole("region", { name: "Alergias do paciente" });
    expect(await within(allergies).findByText(/Não verificadas/)).toBeDefined();
    expect(within(allergies).getByRole("button", { name: "Tentar novamente" })).toBeDefined();
  });

  it("shows the timeline first and loads exams, documents and evolution only when their tab opens", async () => {
    stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);
    await openWithReason(user);

    const tabs = screen.getByRole("tablist", { name: "Prontuário" });
    expect(within(tabs).getByRole("tab", { selected: true }).textContent).toBe("Linha do tempo");
    const count = (suffix: string): number =>
      requestedPaths().filter((path) => path.endsWith(suffix)).length;
    expect(count("/observations")).toBe(0);
    expect(count("/exam-orders")).toBe(0);
    expect(count("/documents")).toBe(0);

    await user.click(within(tabs).getByRole("tab", { name: "Exames" }));
    expect(await screen.findByText("Nenhum exame solicitado")).toBeDefined();
    expect(count("/exam-orders")).toBe(1);

    await user.click(within(tabs).getByRole("tab", { name: "Documentos" }));
    expect(await screen.findByText("Nenhum documento emitido")).toBeDefined();
    expect(count("/documents")).toBe(1);

    await user.click(within(tabs).getByRole("tab", { name: "Evolução" }));
    expect(await screen.findByText("Nenhuma observação registrada.")).toBeDefined();
    expect(count("/observations")).toBe(1);
  });

  it("shows the psychologist only her own sessions, with nothing medical", async () => {
    stubChartApi({
      summary: PSYCHOLOGY_SUMMARY,
      sessions: [
        { id: "s1", sessionNumber: 3, status: "SIGNED", createdAt: "2026-11-30T13:00:00.000Z" },
      ],
    });
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="PSYCHOLOGY" />);
    await openWithReason(user);

    const sessions = await screen.findByRole("region", { name: "Minhas sessões com o paciente" });
    expect(await within(sessions).findByText(/Sessão nº 3/)).toBeDefined();
    expect(screen.getByText("Somente leitura")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Alergias do paciente" })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    const paths = requestedPaths();
    expect(
      paths.some((path) => /allergies|exam-orders|documents|clinical-records/.test(path)),
    ).toBe(false);
  });

  it("requests no summary before the reason is recorded, so a normal visit gets no 403 (F15)", async () => {
    stubChartApi();
    const user = userEvent.setup();
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    await screen.findByRole("dialog", { name: "Motivo do acesso ao prontuário" });
    expect(requestedPaths().filter((path) => path.endsWith("/summary"))).toEqual([]);

    await openWithReason(user);
    const statuses = await Promise.all(
      vi
        .mocked(fetch)
        .mock.results.map(async (result) =>
          result.type === "return" ? (await result.value).status : 0,
        ),
    );
    expect(statuses.filter((status) => status >= 400)).toEqual([]);
  });

  it("opens straight away with today's encounter, without asking for a reason", async () => {
    stubChartApi({ assignedEncounter: true });
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    await screen.findByRole("heading", { level: 1, name: "Maria da Silva" });
    expect(screen.queryByRole("dialog", { name: "Motivo do acesso ao prontuário" })).toBeNull();
  });

  it("says the patient was not found when the clinic does not have them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({ error: { code: "NOT_FOUND", message: "Paciente." } }, { status: 404 }),
      ),
    );
    render(<ReadOnlyChart patientId={PATIENT_ID} variant="MEDICAL" />);

    // The app's 404 state (08/05, D20): a heading and a way out, not a bare line.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Paciente não encontrado" }),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Voltar ao início" }).getAttribute("href")).toBe("/");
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
