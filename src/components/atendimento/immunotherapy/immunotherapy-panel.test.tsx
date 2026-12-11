import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type {
  ImmunotherapyCourseView,
  ImmunotherapyDoseView,
} from "@/lib/immunotherapy/immunotherapy-schemas";
import { ImmunotherapyPanel } from "./immunotherapy-panel";

const PATIENT_ID = "0193a1b2-0000-7000-8000-0000000000a1";
const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-0000000000e1";
const COURSE_ID = "0193a1b2-0000-7000-8000-0000000000c1";
const DOSE_ID = "0193a1b2-0000-7000-8000-0000000000d1";
const CREATED_AT = "2026-12-11T13:00:00.000Z";

interface SentRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function course(overrides: Partial<ImmunotherapyCourseView> = {}): ImmunotherapyCourseView {
  return {
    id: COURSE_ID,
    patientId: PATIENT_ID,
    allergens: "Ácaros (D. pteronyssinus)",
    manufacturer: "FDA Allergenic",
    lotNumber: "L-1",
    concentration: "1:1000",
    phase: "INDUCTION",
    scheduleDescription: null,
    intervalDays: 7,
    status: "ACTIVE",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    nextDoseDate: null,
    doses: [],
    ...overrides,
  };
}

function dose(observationEndsAt: string): ImmunotherapyDoseView {
  return {
    id: DOSE_ID,
    courseId: COURSE_ID,
    encounterId: ENCOUNTER_ID,
    doseNumber: 1,
    administeredAt: new Date(Date.parse(observationEndsAt) - 30 * 60_000).toISOString(),
    doseMl: 0.1,
    arm: "RIGHT",
    lotNumber: "L-1",
    concentration: "1:1000",
    phase: "INDUCTION",
    administeredByName: "Dra. Adalfa",
    observationEndsAt,
    reaction: null,
    lateReaction: null,
  };
}

const reactionBodySchema = z.object({
  onset: z.enum(["IMMEDIATE", "LATE"]).optional(),
  grade: z.enum(["NONE", "LOCAL", "SYSTEMIC"]),
  detail: z.string().optional(),
});

/** The server: the patient's courses as the requests the panel sends leave them. */
function fakeServer(initial: readonly ImmunotherapyCourseView[]): { readonly sent: SentRequest[] } {
  const sent: SentRequest[] = [];
  let courses = [...initial];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body: unknown = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      if (method === "GET") {
        return json({ data: { courses } });
      }
      sent.push({ method, url, body });
      if (url.endsWith(`/patients/${PATIENT_ID}/immunotherapy-courses`)) {
        courses = [...courses, course({ updatedAt: "2026-12-11T13:05:00.000Z" })];
        return json({ data: courses.at(-1) }, 201);
      }
      if (url.endsWith(`/immunotherapy-courses/${COURSE_ID}/doses`)) {
        const applied = dose(new Date(Date.now() + 30 * 60_000).toISOString());
        courses = courses.map((item) => ({ ...item, doses: [applied] }));
        return json({ data: applied }, 201);
      }
      if (url.endsWith(`/immunotherapy-doses/${DOSE_ID}/reaction`)) {
        const { onset, grade, detail } = reactionBodySchema.parse(body);
        const reacted = { grade, detail: detail ?? null, recordedAt: new Date().toISOString() };
        const field = onset === "LATE" ? "lateReaction" : "reaction";
        courses = courses.map((item) => ({
          ...item,
          doses: item.doses.map((applied) => ({ ...applied, [field]: reacted })),
        }));
        return json({ data: courses[0]?.doses[0] }, 201);
      }
      courses = courses.map((item) => ({
        ...item,
        status: "COMPLETED",
        updatedAt: "2026-12-11T13:10:00.000Z",
      }));
      return json({ data: courses[0] });
    }),
  );
  return { sent };
}

function renderPanel(canApply = true) {
  return render(
    <ImmunotherapyPanel
      patientId={PATIENT_ID}
      patientLabel="Maria da Silva"
      encounterId={ENCOUNTER_ID}
      canApply={canApply}
    />,
  );
}

describe("ImmunotherapyPanel (spec 04, D7; review N13)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts a course: picking a phase proposes its interval, and the new course is listed", async () => {
    const server = fakeServer([]);
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("Nenhuma imunoterapia registrada para este paciente.");

    await user.click(screen.getByRole("button", { name: "Nova imunoterapia" }));
    const form = screen.getByRole("form", { name: "Nova imunoterapia" });
    await user.type(within(form).getByLabelText("Alérgenos"), "Ácaros (D. pteronyssinus)");
    await user.type(within(form).getByLabelText("Fabricante"), "FDA Allergenic");
    await user.type(within(form).getByLabelText("Lote"), "L-1");
    await user.type(within(form).getByLabelText("Concentração"), "1:1000");
    await user.selectOptions(within(form).getByLabelText("Fase"), "MAINTENANCE");
    expect(within(form).getByLabelText("Intervalo entre aplicações (dias)")).toHaveProperty(
      "value",
      "30",
    );
    await user.click(within(form).getByRole("button", { name: "Iniciar imunoterapia" }));

    await screen.findByRole("heading", { name: "Ácaros (D. pteronyssinus)" });
    expect(screen.queryByRole("form", { name: "Nova imunoterapia" })).toBeNull();
    expect(server.sent).toEqual([
      {
        method: "POST",
        url: `/api/v1/patients/${PATIENT_ID}/immunotherapy-courses`,
        body: {
          allergens: "Ácaros (D. pteronyssinus)",
          manufacturer: "FDA Allergenic",
          lotNumber: "L-1",
          concentration: "1:1000",
          phase: "MAINTENANCE",
          scheduleDescription: "",
          intervalDays: 30,
        },
      },
    ]);
  });

  it("applies a dose in this encounter, shows its observation and records a systemic reaction with its description", async () => {
    const server = fakeServer([course()]);
    const user = userEvent.setup();
    renderPanel();
    const application = await screen.findByRole("form", { name: "Registrar aplicação" });

    await user.type(within(application).getByLabelText("Dose (ml)"), "0.1");
    await user.selectOptions(within(application).getByLabelText("Braço"), "RIGHT");
    await user.click(within(application).getByRole("button", { name: "Registrar aplicação" }));
    await screen.findByText(/^Em observação até \d{2}:\d{2}$/);

    await user.click(
      screen.getByRole("button", { name: "Registrar reação: Maria da Silva, aplicação 1" }),
    );
    const reaction = screen.getByRole("form", { name: "Reação: Maria da Silva, aplicação 1" });
    await user.click(within(reaction).getByLabelText("Reação sistêmica"));
    await user.type(
      within(reaction).getByLabelText("Descrição da reação"),
      "Urticária generalizada.",
    );
    await user.click(within(reaction).getByRole("button", { name: "Salvar reação" }));

    await screen.findByText("Reação sistêmica: Urticária generalizada.");
    expect(server.sent.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      {
        method: "POST",
        url: `/api/v1/immunotherapy-courses/${COURSE_ID}/doses`,
        body: { encounterId: ENCOUNTER_ID, doseMl: 0.1, arm: "RIGHT" },
      },
      {
        method: "POST",
        url: `/api/v1/immunotherapy-doses/${DOSE_ID}/reaction`,
        body: { grade: "SYSTEMIC", detail: "Urticária generalizada." },
      },
    ]);
  });

  it('records a late reaction after "Sem reação", without offering "Sem reação" again (ticket 21, A11)', async () => {
    const reacted = { grade: "NONE", detail: null, recordedAt: CREATED_AT } as const;
    const server = fakeServer([course({ doses: [{ ...dose(CREATED_AT), reaction: reacted }] })]);
    const user = userEvent.setup();
    renderPanel();

    await user.click(
      await screen.findByRole("button", {
        name: "Registrar reação tardia: Maria da Silva, aplicação 1",
      }),
    );
    const late = screen.getByRole("form", { name: "Reação tardia: Maria da Silva, aplicação 1" });
    expect(screen.queryByRole("button", { name: /^Sem reação/ })).toBeNull();
    await user.click(within(late).getByLabelText("Reação sistêmica"));
    await user.type(within(late).getByLabelText("Descrição da reação"), "Urticária 4 h depois.");
    await user.click(within(late).getByRole("button", { name: "Salvar reação" }));

    await screen.findByText("Reação tardia: Reação sistêmica: Urticária 4 h depois.");
    screen.getByText("Sem reação");
    expect(screen.queryByRole("button", { name: /Registrar reação tardia/ })).toBeNull();
    expect(server.sent).toEqual([
      {
        method: "POST",
        url: `/api/v1/immunotherapy-doses/${DOSE_ID}/reaction`,
        body: { onset: "LATE", grade: "SYSTEMIC", detail: "Urticária 4 h depois." },
      },
    ]);
  });

  it("concludes a course only after confirming, with the version it loaded, and then offers no application", async () => {
    const server = fakeServer([course()]);
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole("form", { name: "Registrar aplicação" });

    await user.click(screen.getByRole("button", { name: "Concluir" }));
    const dialog = screen.getByRole("dialog");
    expect(server.sent).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Concluir" }));

    await screen.findByText("Concluído");
    expect(screen.queryByRole("form", { name: "Registrar aplicação" })).toBeNull();
    expect(server.sent).toEqual([
      {
        method: "PATCH",
        url: `/api/v1/immunotherapy-courses/${COURSE_ID}`,
        body: { status: "COMPLETED", expectedUpdatedAt: CREATED_AT },
      },
    ]);
  });

  it("keeps the history but offers no application once the consultation is closed", async () => {
    fakeServer([
      course({
        doses: [
          {
            ...dose("2026-12-11T13:30:00.000Z"),
            reaction: { grade: "NONE", detail: null, recordedAt: CREATED_AT },
          },
        ],
      }),
    ]);
    renderPanel(false);

    await screen.findByRole("table", { name: "Aplicações de Ácaros (D. pteronyssinus)" });
    expect(screen.getByRole("cell", { name: "Sem reação" })).toBeDefined();
    expect(screen.queryByRole("form", { name: "Registrar aplicação" })).toBeNull();
  });
});
