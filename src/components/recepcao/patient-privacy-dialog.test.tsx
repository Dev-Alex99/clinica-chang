import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { PatientPrivacyDialog } from "./patient-privacy-dialog";

const PATIENT_ID = "0193a1b2-0000-7000-8000-0000000000aa";
const URL = `/api/v1/patients/${PATIENT_ID}/privacy`;
const SUBJECTS = ["PRIVACY_NOTICE", "REMINDERS", "IMAGE_USE"] as const;
type Subject = (typeof SUBJECTS)[number];

const postBodySchema = z.object({
  declarant: z.enum(["PATIENT", "GUARDIAN"]),
  events: z.array(
    z.object({ subject: z.enum(SUBJECTS), action: z.enum(["ACKNOWLEDGED", "GRANTED", "REVOKED"]) }),
  ),
});

interface FakeRecord {
  readonly subject: Subject;
  readonly action: "ACKNOWLEDGED" | "GRANTED" | "REVOKED";
  readonly channel: "ONBOARDING_LINK" | "RECEPTION";
  readonly declarant: "PATIENT" | "GUARDIAN";
  readonly recordedAt: string;
}

/** In-memory fake of GET/POST /api/v1/patients/:id/privacy, newest record first. */
function stubPrivacyApi(initial: readonly FakeRecord[]) {
  let history: FakeRecord[] = [...initial];
  const posts: unknown[] = [];
  const summary = () => ({
    data: {
      patientId: PATIENT_ID,
      currentTextVersion: "0.1-2026-12-16",
      subjects: SUBJECTS.map((subject) => {
        const latest = history.find((entry) => entry.subject === subject);
        return {
          subject,
          status: latest?.action ?? "NONE",
          recordedAt: latest?.recordedAt ?? null,
          channel: latest?.channel ?? null,
          declarant: latest?.declarant ?? null,
          textVersion: latest === undefined ? null : "0.1-2026-12-16",
        };
      }),
      history: history.map((entry, index) => ({
        ...entry,
        id: `r${index}`,
        textVersion: "0.1-2026-12-16",
      })),
    },
  });
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input !== URL) return Response.json({ error: "not found" }, { status: 404 });
    if (init?.method === "POST") {
      const body = postBodySchema.parse(JSON.parse(String(init.body)));
      posts.push(body);
      history = [
        ...body.events.map((event) => ({
          ...event,
          channel: "RECEPTION" as const,
          declarant: body.declarant,
          recordedAt: "2026-12-16T15:00:00.000Z",
        })),
        ...history,
      ];
      return Response.json(summary(), { status: 201 });
    }
    return Response.json(summary());
  });
  return { posts };
}

function statusRow(label: string): HTMLElement {
  const term = screen.getByText(label, { selector: "dt" });
  const row = term.parentElement;
  if (row === null) throw new Error("status row not found");
  return row;
}

describe("PatientPrivacyDialog", () => {
  it("shows 'Sem registro' for a patient without records and records the acknowledgement at the desk", async () => {
    const api = stubPrivacyApi([]);
    const user = userEvent.setup();
    const { container } = render(
      <PatientPrivacyDialog patientId={PATIENT_ID} patientName="Joana Ribeiro" onClose={vi.fn()} />,
    );

    await screen.findByText("Ciência do Aviso de Privacidade", { selector: "dt" });
    for (const label of [
      "Ciência do Aviso de Privacidade",
      "Lembretes e avisos (opcional)",
      "Uso de imagem (opcional)",
    ]) {
      within(statusRow(label)).getByText("Sem registro");
    }
    await expectNoSeriousAxeViolations(container);

    await user.selectOptions(screen.getByLabelText("Quem declarou"), "GUARDIAN");
    await user.click(
      screen.getByRole("checkbox", { name: "Declarou ciência do Aviso de Privacidade" }),
    );
    await user.click(screen.getByRole("button", { name: "Registrar" }));

    await within(statusRow("Ciência do Aviso de Privacidade")).findByText(/Ciência registrada/);
    expect(api.posts).toEqual([
      { declarant: "GUARDIAN", events: [{ subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" }] },
    ]);
    expect(
      screen.queryByRole("checkbox", { name: "Declarou ciência do Aviso de Privacidade" }),
    ).toBeNull();
  });

  it("revokes a granted consent by appending a revocation", async () => {
    const api = stubPrivacyApi([
      {
        subject: "REMINDERS",
        action: "GRANTED",
        channel: "ONBOARDING_LINK",
        declarant: "PATIENT",
        recordedAt: "2026-12-15T12:00:00.000Z",
      },
    ]);
    const user = userEvent.setup();
    render(
      <PatientPrivacyDialog patientId={PATIENT_ID} patientName="Joana Ribeiro" onClose={vi.fn()} />,
    );

    const reminders = await screen.findByText("Lembretes e avisos (opcional)", { selector: "dt" });
    within(statusRow("Lembretes e avisos (opcional)")).getByText(/Autorizado em 15\/12\/2026/);
    expect(reminders).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Revogar Lembretes e avisos" }));

    await within(statusRow("Lembretes e avisos (opcional)")).findByText(/Revogado em/);
    expect(api.posts).toEqual([
      { declarant: "PATIENT", events: [{ subject: "REMINDERS", action: "REVOKED" }] },
    ]);
  });
});
