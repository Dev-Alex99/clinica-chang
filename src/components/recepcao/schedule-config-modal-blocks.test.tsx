import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScheduleBlocksPanel } from "./schedule-config-modal-blocks";
import type { ClinicCatalogDto } from "./types";

const CATALOG: ClinicCatalogDto = { specialties: [], rooms: [], professionals: [] };

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The blocks API: an empty list, and a POST that answers `postResponse`. */
function stubBlocksApi(postResponse: () => Response = () => jsonResponse({ data: {} }, 201)) {
  const requests: RecordedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      requests.push({ url, method, body: typeof init?.body === "string" ? init.body : null });
      if (method === "POST") return postResponse();
      return jsonResponse({ data: [] });
    }),
  );
  return requests;
}

async function renderPanel() {
  const user = userEvent.setup();
  render(
    <ScheduleBlocksPanel
      catalog={CATALOG}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onBusyChange={vi.fn()}
    />,
  );
  await screen.findByText("Nenhum bloqueio ativo ou futuro");
  return user;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ScheduleBlocksPanel", () => {
  it("puts the missing reason on the Motivo field and focuses it, without a request", async () => {
    const requests = stubBlocksApi();
    const user = await renderPanel();

    await user.click(screen.getByRole("button", { name: "Adicionar bloqueio" }));

    const reason = screen.getByLabelText(/Motivo/);
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getAllByText("Informe o motivo (por exemplo: feriado, férias).").length).toBe(1);
    const summary = screen.getByRole("alert");
    expect(within(summary).getByRole("link", { name: "Motivo" })).toBeTruthy();
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("refuses an end time before the start time on the client", async () => {
    const requests = stubBlocksApi();
    const user = await renderPanel();

    await user.click(screen.getByLabelText("Dia inteiro"));
    const start = screen.getByLabelText(/Hora de início/);
    const end = screen.getByLabelText(/Hora de fim/);
    await user.clear(start);
    await user.type(start, "1400");
    await user.clear(end);
    await user.type(end, "0900");
    await user.type(screen.getByLabelText(/Motivo/), "Congresso");
    await user.click(screen.getByRole("button", { name: "Adicionar bloqueio" }));

    await waitFor(() => expect(document.activeElement).toBe(end));
    expect(screen.getAllByText("Informe um horário a partir de 14:00.").length).toBeGreaterThan(0);
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("refuses an end time equal to the start time", async () => {
    const requests = stubBlocksApi();
    const user = await renderPanel();

    await user.click(screen.getByLabelText("Dia inteiro"));
    const start = screen.getByLabelText(/Hora de início/);
    const end = screen.getByLabelText(/Hora de fim/);
    await user.clear(start);
    await user.type(start, "1400");
    await user.clear(end);
    await user.type(end, "1400");
    await user.type(screen.getByLabelText(/Motivo/), "Congresso");
    await user.click(screen.getByRole("button", { name: "Adicionar bloqueio" }));

    await waitFor(() => expect(document.activeElement).toBe(end));
    expect(
      screen.getAllByText("O horário de término deve ser posterior ao horário de início.").length,
    ).toBeGreaterThan(0);
    expect(requests.some((request) => request.method === "POST")).toBe(false);
  });

  it("marks the field a 422 names, and starts clean for the next block after a save", async () => {
    let answer: () => Response = () =>
      jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Dados inválidos.",
            details: [{ path: "reason", message: "Motivo muito curto." }],
          },
        },
        422,
      );
    const requests = stubBlocksApi(() => answer());
    const user = await renderPanel();

    const reason = screen.getByLabelText(/Motivo/);
    await user.type(reason, "X");
    await user.click(screen.getByRole("button", { name: "Adicionar bloqueio" }));

    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect(screen.getAllByText("Motivo muito curto.").length).toBeGreaterThan(0);
    expect(screen.queryByText("Dados inválidos.")).toBeNull();

    answer = () => jsonResponse({ data: {} }, 201);
    await user.type(reason, "eriado");
    await user.click(screen.getByRole("button", { name: "Adicionar bloqueio" }));

    const status = await screen.findByText(/Bloqueio registrado para toda a clínica/);
    expect(status).toBeTruthy();
    expect(requests.filter((request) => request.method === "POST")).toHaveLength(2);
    const fresh = screen.getByLabelText<HTMLInputElement>(/Motivo/);
    expect(fresh.value).toBe("");
    expect(fresh.getAttribute("aria-invalid")).toBeNull();
    expect(within(document.body).queryByText(/Corrija/)).toBeNull();
  });
});
