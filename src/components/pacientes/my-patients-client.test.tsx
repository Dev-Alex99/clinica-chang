import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyPatientItemDto, MyPatientsResponse } from "@/lib/patients/my-patients-schemas";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { MyPatientsClient } from "./my-patients-client";

const ANA = "0193a1b2-0000-7000-8000-00000000a001";
const BRUNO = "0193a1b2-0000-7000-8000-00000000a002";

const MEDICAL_ROWS: readonly MyPatientItemDto[] = [
  {
    domain: "MEDICAL",
    patientId: ANA,
    displayName: "Aninha",
    fullName: "Ana Souza",
    birthDate: "1990-01-01",
    lastVisitAt: "2026-12-10T13:30:00.000Z",
    diagnosis: { system: "CID10", code: "I10", description: "Hipertensão essencial (primária)" },
    hasSevereAllergy: true,
  },
  {
    domain: "MEDICAL",
    patientId: BRUNO,
    displayName: "Bruno Lima",
    fullName: "Bruno Lima",
    birthDate: "1985-06-15",
    lastVisitAt: "2026-12-01T12:00:00.000Z",
    diagnosis: null,
    hasSevereAllergy: false,
  },
];

function page(
  data: readonly MyPatientItemDto[],
  options: { readonly total?: number; readonly offset?: number } = {},
): MyPatientsResponse {
  return {
    data: [...data],
    domain: data[0]?.domain ?? "MEDICAL",
    pagination: { total: options.total ?? data.length, limit: 20, offset: options.offset ?? 0 },
  };
}

const fetchMock = vi.fn<typeof fetch>();

function requestedUrls(): URL[] {
  return fetchMock.mock.calls.map(([input]) => new URL(String(input), "http://localhost"));
}

function lastQuery(): URLSearchParams {
  const urls = requestedUrls();
  const last = urls.at(-1);
  if (last === undefined) {
    throw new Error("no request");
  }
  return last.searchParams;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("MyPatientsClient (spec 07, ticket 01)", () => {
  it("lists the attended patients with age, last visit, diagnosis and the severe-allergy flag, each opening the chart", async () => {
    fetchMock.mockResolvedValue(Response.json(page(MEDICAL_ROWS)));

    render(<MyPatientsClient />);

    const table = await screen.findByRole("table", { name: "Pacientes atendidos" });
    const ana = within(table).getByRole("link", { name: /Aninha/ });
    expect(ana.getAttribute("href")).toBe(`/pacientes/${ANA}/prontuario`);
    const anaRow = ana.closest("tr");
    expect(anaRow?.textContent).toContain("Nome civil: Ana Souza");
    expect(anaRow?.textContent).toContain("anos");
    expect(anaRow?.textContent).toContain("10/12/2026");
    expect(anaRow?.textContent).toContain("I10");
    expect(anaRow?.textContent).toContain("Hipertensão essencial (primária)");
    expect(within(anaRow ?? table).getByText("Alergia grave")).toBeDefined();
    const brunoRow = within(table)
      .getByRole("link", { name: /Bruno Lima/ })
      .closest("tr");
    expect(brunoRow?.textContent).toContain("Sem diagnóstico registrado");
    expect(brunoRow?.textContent).not.toContain("Alergia grave");
    expect(lastQuery().get("period")).toBe("30");
    expect(lastQuery().get("offset")).toBe("0");
  });

  it("explains the empty list: the patients attended will appear here", async () => {
    fetchMock.mockResolvedValue(Response.json(page([])));

    render(<MyPatientsClient />);

    expect(await screen.findByText("Nenhum paciente atendido nos últimos 30 dias")).toBeDefined();
    expect(screen.getByText(/Aqui aparecem os pacientes que você atende/)).toBeDefined();
  });

  it("reloads with the chosen period and the search text", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async () => Response.json(page(MEDICAL_ROWS)));
    render(<MyPatientsClient />);
    await screen.findByRole("table", { name: "Pacientes atendidos" });

    await user.click(screen.getByRole("radio", { name: "7 dias" }));
    await waitFor(() => expect(lastQuery().get("period")).toBe("7"));

    await user.type(screen.getByRole("searchbox", { name: "Buscar na lista" }), "ani");
    await waitFor(() => expect(lastQuery().get("q")).toBe("ani"));
    expect(lastQuery().get("period")).toBe("7");
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input) => {
      const offset = Number(new URL(String(input), "http://localhost").searchParams.get("offset"));
      return Response.json(page(MEDICAL_ROWS, { total: 45, offset }));
    });
    render(<MyPatientsClient />);
    expect(await screen.findByText("1–20 de 45")).toBeDefined();
    expect(screen.getByRole("button", { name: "Anterior" }).hasAttribute("disabled")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Próxima" }));

    expect(await screen.findByText("21–40 de 45")).toBeDefined();
    expect(lastQuery().get("offset")).toBe("20");
  });

  it("shows the server's error with a way to try again", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: { code: "FORBIDDEN", message: "Apenas médicos e psicólogos têm a lista." } },
        { status: 403 },
      ),
    );
    render(<MyPatientsClient />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Apenas médicos e psicólogos têm a lista.");

    fetchMock.mockResolvedValueOnce(Response.json(page(MEDICAL_ROWS)));
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("table", { name: "Pacientes atendidos" })).toBeDefined();
  });

  it("shows a psychologist no diagnosis or allergy column", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        page([
          {
            domain: "PSYCHOLOGY",
            patientId: ANA,
            displayName: "Ana Souza",
            fullName: "Ana Souza",
            birthDate: "1990-01-01",
            lastVisitAt: "2026-12-10T13:30:00.000Z",
          },
        ]),
      ),
    );

    render(<MyPatientsClient />);

    const table = await screen.findByRole("table", { name: "Pacientes atendidos" });
    expect(within(table).queryByRole("columnheader", { name: "Diagnóstico" })).toBeNull();
    expect(within(table).getByRole("columnheader", { name: "Última sessão" })).toBeDefined();
  });

  it("has no serious accessibility violations", async () => {
    fetchMock.mockResolvedValue(Response.json(page(MEDICAL_ROWS)));
    const { container } = render(<MyPatientsClient />);
    await screen.findByRole("table", { name: "Pacientes atendidos" });

    await expectNoSeriousAxeViolations(container);
  });
});
