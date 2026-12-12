import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TvPanelClient } from "./tv-panel-client";

// Saturday 12 December 2026, 11:00 in Bahia (UTC-3).
const NOW = new Date("2026-12-12T14:00:00.000Z");

class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  close(): void {}
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function call(id: string, full: string, initials: string, room: string, minutesAgo: number) {
  return {
    id,
    queueNumber: id.toUpperCase(),
    fullDisplayName: full,
    privacyDisplayName: initials,
    roomName: room,
    status: "CALLED",
    calledAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
  };
}

function callsPayload(fullNamesAllowed: boolean) {
  return {
    data: {
      dateBahia: "2026-12-12",
      fullNamesAllowed,
      currentCall: call("a014", "Maria das Graças Santos", "Maria das G. S.", "Consultório 2", 0),
      recentCalls: [call("a013", "Antônio Carlos Lima", "Antônio C. L.", "Consultório 1", 6)],
    },
  };
}

function stubFetch(routes: Record<string, () => Response>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const handler = routes[url];
      return Promise.resolve(handler === undefined ? jsonResponse({}, 404) : handler());
    }),
  );
}

function renderLive(): void {
  render(
    <TvPanelClient
      initialPaired
      initialLabel="TV da recepção"
      initialPendingCode={null}
      initialExpiresAt={null}
      brandName="Clínica Aurora"
    />,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date", "setInterval", "setTimeout"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TV panel while it waits to be paired", () => {
  beforeEach(() => {
    stubFetch({
      "/api/public/painel/pair": () =>
        jsonResponse(
          {
            data: {
              pairingCode: "G7W-C2T",
              expiresAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
            },
          },
          201,
        ),
      "/api/public/painel/status": () => jsonResponse({ data: { status: "UNPAIRED" } }),
    });
  });

  it("shows the CuraDesk Acolhida brand, the code to type and its countdown", async () => {
    render(
      <TvPanelClient
        initialPaired={false}
        initialLabel={null}
        initialPendingCode={null}
        initialExpiresAt={null}
        brandName="CuraDesk"
      />,
    );

    expect(await screen.findByText("G7W-C2T")).toBeTruthy();
    expect(screen.getByRole("img", { name: "CuraDesk" })).toBeTruthy();
    expect(screen.getByText(/Expira em 1[45]:\d\d/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Conectar TV da sala de espera",
    );
  });

  it("writes the date in sentence case", async () => {
    render(
      <TvPanelClient
        initialPaired={false}
        initialLabel={null}
        initialPendingCode={null}
        initialExpiresAt={null}
        brandName="CuraDesk"
      />,
    );

    expect(await screen.findByText("Sábado, 12 de dezembro")).toBeTruthy();
  });
});

describe("TV panel on air", () => {
  it("names the clinic, credits CuraDesk and dates the day in sentence case", async () => {
    stubFetch({ "/api/v1/painel/calls": () => jsonResponse(callsPayload(false)) });
    renderLive();

    expect(await screen.findByText("Sábado, 12 de dezembro")).toBeTruthy();
    expect(screen.getByText("Clínica Aurora")).toBeTruthy();
    expect(screen.getByRole("img", { name: "CuraDesk" })).toBeTruthy();
  });

  it("announces the current call by initials and says where to go", async () => {
    stubFetch({ "/api/v1/painel/calls": () => jsonResponse(callsPayload(false)) });
    renderLive();

    const name = await screen.findByRole("heading", { level: 1, name: "Maria das G. S." });
    expect(name).toBeTruthy();
    expect(screen.getByText("Dirija-se ao Consultório 2")).toBeTruthy();
    expect(screen.getByText("Senha A014")).toBeTruthy();
    const recent = screen.getByRole("list", { name: "Últimas chamadas" });
    expect(within(recent).getByText("Antônio C. L.")).toBeTruthy();
    expect(screen.queryByText("Maria das Graças Santos")).toBeNull();
  });

  it("offers no full-name switch when the clinic does not allow full names", async () => {
    stubFetch({ "/api/v1/painel/calls": () => jsonResponse(callsPayload(false)) });
    renderLive();

    await screen.findByRole("heading", { level: 1, name: "Maria das G. S." });
    expect(screen.queryByRole("button", { name: /Privacidade/ })).toBeNull();
  });

  it("keeps privacy on by default and shows full names only when switched off", async () => {
    stubFetch({ "/api/v1/painel/calls": () => jsonResponse(callsPayload(true)) });
    renderLive();

    await screen.findByRole("heading", { level: 1, name: "Maria das G. S." });
    const privacy = screen.getByRole("button", { name: /Privacidade/ });
    expect(privacy.getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(privacy);

    expect(privacy.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("heading", { level: 1, name: "Maria das Graças Santos" })).toBeTruthy();
    expect(screen.getByText("Antônio Carlos Lima")).toBeTruthy();
  });

  it("says in words whether the live feed is connected", async () => {
    stubFetch({ "/api/v1/painel/calls": () => jsonResponse(callsPayload(false)) });
    renderLive();
    await screen.findByRole("heading", { level: 1, name: "Maria das G. S." });

    act(() => FakeEventSource.last?.onopen?.());
    expect(screen.getByText("Ao vivo")).toBeTruthy();

    act(() => FakeEventSource.last?.onerror?.());
    expect(screen.getByText("Reconectando")).toBeTruthy();
  });

  it("welcomes the waiting room when nobody is being called", async () => {
    stubFetch({
      "/api/v1/painel/calls": () =>
        jsonResponse({
          data: {
            dateBahia: "2026-12-12",
            fullNamesAllowed: false,
            currentCall: null,
            recentCalls: [],
          },
        }),
    });
    renderLive();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Bem-vindo à Clínica Aurora" }),
    ).toBeTruthy();
    expect(screen.getByText("Nenhuma chamada anterior hoje.")).toBeTruthy();
  });
});
