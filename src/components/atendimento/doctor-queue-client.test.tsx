import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AuthActor } from "@/lib/auth/roles";
import { DoctorQueueClient } from "./doctor-queue-client";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000011";
const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000013";
const NOT_SIGNED_MESSAGE = "Assine o prontuário antes de finalizar o atendimento.";

const doctor: AuthActor = {
  userId: "0193a1b2-0000-7000-8000-000000000014",
  roles: ["DOCTOR"],
  activeRole: "DOCTOR",
  isActive: true,
  professionalId: PROFESSIONAL_ID,
  councilType: "CRM",
  councilNumber: "12345",
  councilActive: true,
};

/** An encounter exactly as `GET /api/v1/encounters` serializes it. */
const inProgressEncounter = {
  id: ENCOUNTER_ID,
  appointmentId: null,
  patientId: "0193a1b2-0000-7000-8000-000000000012",
  patientDisplayName: "Maria da Silva",
  patientAgeLabel: "36 anos",
  appointmentType: "WALK_IN",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: PROFESSIONAL_ID,
  professionalName: "Dr. João Chang",
  specialtyId: "0193a1b2-0000-7000-8000-000000000015",
  specialtyCode: "CLINICA_GERAL",
  specialtyName: "Clínica Geral",
  roomId: "0193a1b2-0000-7000-8000-000000000016",
  roomCode: "C1",
  roomName: "Consultório 1",
  queueNumber: "N001",
  priorityLevel: "NORMAL",
  status: "IN_PROGRESS",
  checkedInAt: "2026-12-10T12:00:00.000Z",
  calledAt: "2026-12-10T12:10:00.000Z",
  startedAt: "2026-12-10T12:11:00.000Z",
  finishedAt: null,
  checkedInBy: "0193a1b2-0000-7000-8000-000000000017",
  version: 3,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:11:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("DoctorQueueClient", () => {
  it("shows each waiting patient's visit type, age, reception note and reception triage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse({
          data: [
            {
              ...inProgressEncounter,
              id: "0193a1b2-0000-7000-8000-000000000021",
              patientDisplayName: "José Pereira",
              patientAgeLabel: "42 anos",
              appointmentType: "FOLLOW_UP",
              receptionNote: "Trouxe os exames de sangue.",
              triage: {
                recorded: true,
                chiefComplaintPreview: "Febre há 2 dias",
                flags: ["FEVER", "SPO2_LOW"],
              },
              status: "WAITING",
              calledAt: null,
              startedAt: null,
              version: 1,
            },
          ],
        }),
      ),
    );

    render(<DoctorQueueClient actor={doctor} />);

    const waiting = await screen.findByRole("region", { name: "Próximos na fila" });
    const row = await within(waiting).findByRole("listitem");
    within(row).getByText("Retorno");
    within(row).getByText("42 anos");
    within(row).getByText("Trouxe os exames de sangue.");
    within(row).getByText("Triagem ✓");
    within(row).getByText("Febre há 2 dias");
    within(row).getByText("Febre");
    within(row).getByText("SpO₂ baixa");
  });

  it("explains that the prontuário must be signed and links to it when finishing is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === `/api/v1/encounters/${ENCOUNTER_ID}/transition`) {
          expect(init?.method).toBe("POST");
          return jsonResponse(
            {
              type: "about:blank",
              title: "Conflict",
              status: 409,
              code: "ENCOUNTER_RECORD_NOT_SIGNED",
              detail: NOT_SIGNED_MESSAGE,
            },
            409,
          );
        }
        return jsonResponse({ data: [inProgressEncounter] });
      }),
    );
    const user = userEvent.setup();

    render(<DoctorQueueClient actor={doctor} />);
    await user.click(
      await screen.findByRole("button", { name: "Finalizar atendimento de Maria da Silva" }),
    );

    const alert = await screen.findByRole("alert");
    within(alert).getByText(NOT_SIGNED_MESSAGE);
    const link = within(alert).getByRole("link", { name: "Abrir prontuário" });
    expect(link.getAttribute("href")).toBe(`/atendimento/${ENCOUNTER_ID}`);
  });

  it('arrives from "Assinar, finalizar e chamar próximo" with the called patient\'s "Iniciar atendimento" focused', async () => {
    const calledId = "0193a1b2-0000-7000-8000-000000000031";
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse({
          data: [
            {
              ...inProgressEncounter,
              id: calledId,
              patientDisplayName: "João Souza",
              status: "CALLED",
              startedAt: null,
            },
          ],
        }),
      ),
    );
    window.history.replaceState(null, "", `/atendimento?chamado=${calledId}`);

    try {
      render(<DoctorQueueClient actor={doctor} />);

      const start = await screen.findByRole("button", {
        name: "Iniciar atendimento de João Souza",
      });
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(start);
      });
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("keeps the keyboard on the next step: Alt+C focuses Iniciar atendimento, Enter then focuses the prontuário link", async () => {
    const waitingId = "0193a1b2-0000-7000-8000-000000000041";
    const waitingEncounter = {
      ...inProgressEncounter,
      id: waitingId,
      patientDisplayName: "Ana Lima",
      status: "WAITING",
      calledAt: null,
      startedAt: null,
      version: 1,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === `/api/v1/encounters/${waitingId}/transition`) {
          const body: unknown = JSON.parse(String(init?.body));
          const target =
            typeof body === "object" && body !== null && "targetStatus" in body
              ? body.targetStatus
              : null;
          return jsonResponse({
            data:
              target === "CALLED"
                ? {
                    ...waitingEncounter,
                    status: "CALLED",
                    calledAt: "2026-12-10T12:10:00.000Z",
                    version: 2,
                  }
                : {
                    ...waitingEncounter,
                    status: "IN_PROGRESS",
                    calledAt: "2026-12-10T12:10:00.000Z",
                    startedAt: "2026-12-10T12:11:00.000Z",
                    version: 3,
                  },
          });
        }
        return jsonResponse({ data: [waitingEncounter] });
      }),
    );
    const user = userEvent.setup();

    render(<DoctorQueueClient actor={doctor} />);
    await screen.findByRole("region", { name: "Próximos na fila" });
    await screen.findByText("Ana Lima");
    await user.keyboard("{Alt>}c{/Alt}");

    const start = await screen.findByRole("button", { name: "Iniciar atendimento de Ana Lima" });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(start);
    });
    await user.keyboard("{Enter}");

    const open = await screen.findByRole("link", { name: "Abrir prontuário clínico de Ana Lima" });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(open);
    });
  });

  it('shows the Alt+C hint on "Chamar próximo" only while someone waits to be called', async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => jsonResponse({ data: [inProgressEncounter] })),
    );

    render(<DoctorQueueClient actor={doctor} />);

    // A disabled button's dimmed hint fails the contrast axe checks (spec 04, ticket 20): no hint.
    await screen.findByRole("button", { name: "Finalizar atendimento de Maria da Silva" });
    const callNext = screen.getByRole("button", { name: /^Chamar próximo/ });
    expect(callNext).toHaveProperty("disabled", true);
    expect(within(callNext).queryByText("Alt+C")).toBeNull();
  });

  it('has one "Chamar próximo"; the empty current panel explains the shortcut without repeating it', async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse({
          data: [
            {
              ...inProgressEncounter,
              status: "WAITING",
              calledAt: null,
              startedAt: null,
              version: 1,
            },
          ],
        }),
      ),
    );

    render(<DoctorQueueClient actor={doctor} />);

    await screen.findByRole("button", { name: "Chamar Maria da Silva" });
    expect(screen.getAllByRole("button", { name: /^Chamar próximo/ })).toHaveLength(1);
    const current = screen.getByRole("region", { name: "Atendimento atual" });
    expect(within(current).queryByRole("button")).toBeNull();
    within(current).getByText(/Alt\+C/);
  });

  it("counts the day's queue with the same status labels the rows use", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        jsonResponse({
          data: [
            inProgressEncounter,
            {
              ...inProgressEncounter,
              id: "0193a1b2-0000-7000-8000-000000000051",
              patientDisplayName: "Rita Souza",
              status: "WAITING",
              calledAt: null,
              startedAt: null,
            },
          ],
        }),
      ),
    );

    render(<DoctorQueueClient actor={doctor} />);

    const summary = await screen.findByRole("list", { name: "Resumo da fila de hoje" });
    await within(summary).findByRole("listitem", { name: "Aguardando: 1" });
    within(summary).getByRole("listitem", { name: "Em atendimento: 1" });
    within(summary).getByRole("listitem", { name: "Chamado: 0" });
    within(summary).getByRole("listitem", { name: "Finalizado: 0" });
    const current = screen.getByRole("region", { name: "Atendimento atual" });
    within(current).getByText("Em atendimento");
  });

  it('keeps "Faltou" out of the called card\'s visible buttons and confirms it before sending', async () => {
    const calledId = "0193a1b2-0000-7000-8000-000000000061";
    const sent: unknown[] = [];
    const called = {
      ...inProgressEncounter,
      id: calledId,
      patientDisplayName: "Lia Costa",
      status: "CALLED",
      startedAt: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === `/api/v1/encounters/${calledId}/transition`) {
          sent.push(JSON.parse(String(init?.body)));
          return jsonResponse({ data: { ...called, status: "NO_SHOW", version: 4 } });
        }
        return jsonResponse({ data: [called] });
      }),
    );
    const user = userEvent.setup();

    render(<DoctorQueueClient actor={doctor} />);

    const card = await screen.findByRole("article", { name: "Lia Costa" });
    expect(within(card).queryByRole("button", { name: /Faltou|falta/ })).toBeNull();
    await user.click(within(card).getByRole("button", { name: "Mais ações para Lia Costa" }));
    await user.click(within(card).getByRole("menuitem", { name: "Registrar falta", hidden: true }));
    const dialog = screen.getByRole("dialog", { name: "Registrar falta de Lia Costa?" });
    expect(sent).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Registrar falta" }));

    await vi.waitFor(() => {
      expect(sent).toEqual([{ targetStatus: "NO_SHOW", version: 3 }]);
    });
  });
});
