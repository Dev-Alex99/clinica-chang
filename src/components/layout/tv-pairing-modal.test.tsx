import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TvPairingModal } from "./tv-pairing-modal";

const RECEPTION_TV = {
  id: "tv-1",
  label: "TV da recepção",
  status: "PAIRED",
  pairedAt: "2026-12-10T12:00:00.000Z",
  lastSeenAt: "2026-12-12T13:55:00.000Z",
};

interface Request {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubApi(initialDevices: readonly unknown[]): Request[] {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      requests.push({ method, url, body });
      if (method === "GET") return Promise.resolve(jsonResponse({ data: initialDevices }));
      if (method === "POST") {
        return Promise.resolve(
          jsonResponse({ data: { ...RECEPTION_TV, id: "tv-2", label: "TV do corredor" } }),
        );
      }
      return Promise.resolve(jsonResponse({ data: { id: "tv-1", status: "REVOKED" } }));
    }),
  );
  return requests;
}

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function dialog(): HTMLElement {
  return screen.getByRole("dialog", { hidden: true });
}

describe("TV pairing dialog", () => {
  it("renders nothing while closed", () => {
    stubApi([]);
    render(<TvPairingModal isOpen={false} onClose={() => {}} />);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("tells reception to open this platform's /painel on the TV, never a clinic's old domain", async () => {
    stubApi([]);
    render(<TvPairingModal isOpen onClose={() => {}} />);

    expect(
      within(dialog()).getByRole("heading", { level: 2, name: "TVs da sala de espera" }),
    ).toBeTruthy();
    expect(within(dialog()).getByText(`${window.location.host}/painel`)).toBeTruthy();
    expect(dialog().textContent).not.toMatch(/clinicachang/i);
    expect(await within(dialog()).findByText("Nenhuma TV vinculada")).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog()).getByLabelText("Código da TV"));
  });

  it("pairs a TV with the code it shows and lists it", async () => {
    const requests = stubApi([]);
    render(<TvPairingModal isOpen onClose={() => {}} />);
    const scope = within(dialog());

    await userEvent.type(scope.getByLabelText("Código da TV"), "g7wc2t");
    expect(scope.getByLabelText<HTMLInputElement>("Código da TV").value).toBe("G7W-C2T");
    const name = scope.getByLabelText("Nome da TV (opcional)");
    await userEvent.clear(name);
    await userEvent.type(name, "TV do corredor");
    await userEvent.click(scope.getByRole("button", { name: "Vincular TV" }));

    expect(await scope.findByText(/TV vinculada/)).toBeTruthy();
    expect(requests.find((request) => request.method === "POST")?.body).toEqual({
      code: "G7WC2T",
      label: "TV do corredor",
    });
    expect(scope.getByRole("list", { name: "TVs vinculadas" }).textContent).toContain(
      "TV do corredor",
    );
  });

  it("asks for the whole code before sending it", async () => {
    const requests = stubApi([]);
    render(<TvPairingModal isOpen onClose={() => {}} />);
    const scope = within(dialog());

    await userEvent.type(scope.getByLabelText("Código da TV"), "G7W");
    await userEvent.click(scope.getByRole("button", { name: "Vincular TV" }));

    expect(
      await scope.findByText("Digite os 6 caracteres do código exibido na tela da TV."),
    ).toBeTruthy();
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("unpairs a TV only after a confirmation that starts on the safe choice", async () => {
    const requests = stubApi([RECEPTION_TV]);
    render(<TvPairingModal isOpen onClose={() => {}} />);
    const scope = within(dialog());
    const list = await scope.findByRole("list", { name: "TVs vinculadas" });

    await userEvent.click(within(list).getByRole("button", { name: "Desvincular TV da recepção" }));

    expect(requests.some((request) => request.method === "DELETE")).toBe(false);
    expect(document.activeElement).toBe(within(list).getByRole("button", { name: "Cancelar" }));

    await userEvent.click(within(list).getByRole("button", { name: "Desvincular" }));

    await waitFor(() => {
      expect(scope.queryByText("TV da recepção")).toBeNull();
    });
    expect(requests.find((request) => request.method === "DELETE")?.url).toBe(
      "/api/v1/tv-devices/tv-1",
    );
  });

  it("closes from the × button", async () => {
    stubApi([]);
    const onClose = vi.fn();
    render(<TvPairingModal isOpen onClose={onClose} />);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Fechar" }));

    expect(onClose).toHaveBeenCalled();
  });
});
