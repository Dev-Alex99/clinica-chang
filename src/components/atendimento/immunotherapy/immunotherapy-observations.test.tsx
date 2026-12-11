import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImmunotherapyObservation } from "@/lib/immunotherapy/immunotherapy-schemas";
import { ImmunotherapyObservations } from "./immunotherapy-observations";

const DOSE_ID = "0193a1b2-0000-7000-8000-0000000000d1";
const START = new Date("2026-12-11T13:50:00.000Z"); // 10:50 in Bahia

function observation(): ImmunotherapyObservation {
  return {
    doseId: DOSE_ID,
    courseId: "0193a1b2-0000-7000-8000-0000000000c1",
    patientId: "0193a1b2-0000-7000-8000-0000000000a1",
    patientDisplayName: "Maria da Silva",
    encounterId: "0193a1b2-0000-7000-8000-0000000000e1",
    administeredAt: START.toISOString(),
    observationEndsAt: new Date(START.getTime() + 30 * 60_000).toISOString(),
  };
}

function reactedDose() {
  const item = observation();
  return {
    id: item.doseId,
    courseId: item.courseId,
    encounterId: item.encounterId,
    doseNumber: 1,
    administeredAt: item.administeredAt,
    doseMl: 0.1,
    arm: "LEFT",
    lotNumber: "L-1",
    concentration: "1:1000",
    phase: "INDUCTION",
    administeredByName: "Dra. Adalfa",
    observationEndsAt: item.observationEndsAt,
    reaction: { grade: "NONE", detail: null, recordedAt: new Date().toISOString() },
    lateReaction: null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The server: the doses awaiting a reaction, until one is recorded. */
function fakeServer(): { readonly reactions: unknown[] } {
  const reactions: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith(`/api/v1/immunotherapy-doses/${DOSE_ID}/reaction`)) {
        reactions.push(JSON.parse(String(init?.body)));
        return json({ data: reactedDose() }, 201);
      }
      return json({ data: reactions.length === 0 ? [observation()] : [] });
    }),
  );
  return { reactions };
}

describe("ImmunotherapyObservations (the doctor's home)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps showing the observation after opening another patient and after reloading", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(START.getTime() + 5 * 60_000) });
    fakeServer();

    const first = render(<ImmunotherapyObservations refreshToken={0} />);
    await screen.findByText("Em observação até 11:20");
    // Opening another patient leaves the home; coming back (or reloading) mounts it afresh.
    first.unmount();
    render(<ImmunotherapyObservations refreshToken={0} />);

    const region = screen.getByRole("region", { name: "Imunoterapia em observação" });
    await within(region).findByText("Em observação até 11:20");
    within(region).getByText("Maria da Silva");
  });

  it("asks for the reaction when the observation ends and records NONE with one click", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(START.getTime() + 29 * 60_000) });
    const server = fakeServer();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<ImmunotherapyObservations refreshToken={0} />);
    await screen.findByText("Em observação até 11:20");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000);
    });

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Observação de Maria da Silva terminou: registre a reação.",
      ),
    );
    screen.getByText("Observação encerrada às 11:20: registre a reação");
    await user.click(screen.getByRole("button", { name: "Sem reação: Maria da Silva" }));

    expect(server.reactions).toEqual([{ grade: "NONE" }]);
    await waitFor(() => expect(screen.queryByText("Maria da Silva")).toBeNull());
  });
});
