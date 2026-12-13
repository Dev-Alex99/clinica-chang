import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuditSection } from "./audit-section";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const ANA = "0193a1b2-0000-7000-8000-00000000a001";
const BIA = "0193a1b2-0000-7000-8000-00000000a002";

interface FakeEvent {
  readonly id: string;
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly actorName: string | null;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly patientId: string | null;
  readonly ipAddress: string | null;
  readonly createdAt: string;
}

function chartRead(minute: number): FakeEvent {
  return {
    id: `0193a1b2-0000-7000-8000-0000000001${String(minute).padStart(2, "0")}`,
    actorId: ANA,
    actorRole: "DOCTOR",
    actorName: "Dra. Ana Lima",
    actorEmail: "ana@clinica.com.br",
    action: "CLINICAL_RECORD_VIEWED",
    resourceType: "clinical_record",
    resourceId: "0193a1b2-0000-7000-8000-00000000c001",
    patientId: "0193a1b2-0000-7000-8000-00000000p001",
    ipAddress: "10.0.0.7",
    createdAt: `2026-12-10T12:${String(minute).padStart(2, "0")}:00.000Z`,
  };
}

/** Six reads of one chart by Dra. Ana (09:12–09:40 in Bahia), then a patient list by Bia. */
const EVENTS: readonly FakeEvent[] = [
  chartRead(40),
  chartRead(35),
  chartRead(30),
  chartRead(25),
  chartRead(20),
  chartRead(12),
  {
    ...chartRead(5),
    id: "0193a1b2-0000-7000-8000-0000000002ff",
    actorId: BIA,
    actorRole: "SECRETARY",
    actorName: "Bia Souza",
    actorEmail: "bia@clinica.com.br",
    action: "PATIENTS_LISTED",
    resourceType: "patient",
    resourceId: null,
    patientId: null,
  },
];

interface FakeApi {
  readonly requested: string[];
  exportStatus: number;
}

function fakeAuditApi(total = EVENTS.length): FakeApi {
  const api: FakeApi = { requested: [], exportStatus: 200 };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      api.requested.push(url);
      if (url.startsWith("/api/v1/admin/users")) {
        return Response.json({
          users: [ANA, BIA].map((id, index) => ({
            id,
            email: index === 0 ? "ana@clinica.com.br" : "bia@clinica.com.br",
            fullName: index === 0 ? "Dra. Ana Lima" : "Bia Souza",
            isActive: true,
            lastLoginAt: null,
            mfaEnabled: false,
            roles: [index === 0 ? "DOCTOR" : "SECRETARY"],
            professional: null,
          })),
        });
      }
      if (url.startsWith("/api/v1/admin/audit-logs/export")) {
        if (api.exportStatus !== 200) {
          return Response.json(
            { error: { code: "AUDIT_EXPORT_TOO_LARGE", message: "Escolha um período menor." } },
            { status: api.exportStatus },
          );
        }
        return new Response("﻿Data e hora\r\n", {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="registro-de-atividades.csv"',
          },
        });
      }
      if (url.startsWith("/api/v1/admin/audit-logs")) {
        const offset = Number(new URL(url, "http://local").searchParams.get("offset"));
        return Response.json({
          data: EVENTS,
          pagination: { total, limit: 100, offset },
        });
      }
      return Response.json({ error: { message: "Indisponível no teste." } }, { status: 503 });
    }),
  );
  return api;
}

function lastAuditRequest(api: FakeApi): URLSearchParams {
  const url = api.requested.filter((item) => item.startsWith("/api/v1/admin/audit-logs?")).at(-1);
  return new URL(url ?? "", "http://local").searchParams;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/admin/auditoria");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("AuditSection (09/04)", () => {
  it("joins the repeated reads into one row that opens to every event, and counts them all", async () => {
    fakeAuditApi();
    const user = userEvent.setup();
    render(<AuditSection />);

    const table = await screen.findByRole("table", { name: "Registro de atividades da clínica" });
    expect(await screen.findByText("Exibindo 1–7 de 7 eventos")).toBeDefined();
    const body = within(table).getAllByRole("rowgroup")[1];
    if (body === undefined) throw new Error("no table body");
    expect(within(body).getAllByRole("row")).toHaveLength(2);

    const toggle = within(table).getByRole("button", { name: "Mostrar os 6 eventos" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const groupRow = toggle.closest("tr");
    expect(groupRow?.textContent).toContain("Prontuário médico acessado");
    expect(groupRow?.textContent).toContain("09:12–09:40");

    await user.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(body).getAllByRole("row")).toHaveLength(2 + 6);
    expect(within(body).getByText("10/12/2026, 09:12:00")).toBeDefined();
    expect(within(body).getByText("10/12/2026, 09:40:00")).toBeDefined();
    expect(table.textContent).not.toMatch(/[A-Z]{2,}_[A-Z]/);
  });

  it("reads the filters from the address, sends them, and writes a change back", async () => {
    window.history.replaceState(
      null,
      "",
      `/admin/auditoria?actorId=${ANA}&category=read&fromDate=2026-12-01&toDate=2026-12-10`,
    );
    const api = fakeAuditApi();
    const user = userEvent.setup();
    render(<AuditSection />);

    await screen.findByText("Exibindo 1–7 de 7 eventos");
    const sent = lastAuditRequest(api);
    expect(sent.get("actorId")).toBe(ANA);
    expect(sent.get("category")).toBe("read");
    expect(sent.get("fromDate")).toBe("2026-12-01");
    expect(sent.get("toDate")).toBe("2026-12-10");
    expect(screen.getByRole("combobox", { name: "Pessoa" })).toHaveProperty("value", ANA);

    await user.selectOptions(screen.getByRole("combobox", { name: "Tipo" }), "access");

    await vi.waitFor(() => {
      expect(lastAuditRequest(api).get("category")).toBe("access");
    });
    expect(new URLSearchParams(window.location.search).get("category")).toBe("access");
    expect(new URLSearchParams(window.location.search).get("actorId")).toBe(ANA);

    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await vi.waitFor(() => {
      expect(lastAuditRequest(api).get("category")).toBeNull();
    });
    expect(window.location.search).toBe("");
  });

  it("pages through events and goes back to the first page when a filter changes", async () => {
    const api = fakeAuditApi(260);
    const user = userEvent.setup();
    render(<AuditSection />);

    expect(await screen.findByText("Exibindo 1–7 de 260 eventos")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Próxima" }));
    expect(await screen.findByText("Exibindo 101–107 de 260 eventos")).toBeDefined();

    await user.selectOptions(screen.getByRole("combobox", { name: "Área" }), "patient");
    expect(await screen.findByText("Exibindo 1–7 de 260 eventos")).toBeDefined();
    expect(lastAuditRequest(api).get("offset")).toBe("0");
    expect(lastAuditRequest(api).get("resourceType")).toBe("patient");
  });

  it("exports the filtered events, and explains a refused export", async () => {
    window.history.replaceState(null, "", "/admin/auditoria?category=write");
    const api = fakeAuditApi();
    // jsdom has no object URLs: the download link only needs one to exist.
    Object.defineProperty(URL, "createObjectURL", { value: () => "blob:x", configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: () => undefined, configurable: true });
    const saved = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<AuditSection />);
    await screen.findByText("Exibindo 1–7 de 7 eventos");

    await user.click(screen.getByRole("button", { name: "Exportar CSV" }));
    await vi.waitFor(() => {
      expect(api.requested).toContain("/api/v1/admin/audit-logs/export?category=write");
    });
    await vi.waitFor(() => {
      expect(saved).toHaveBeenCalledOnce();
    });

    api.exportStatus = 422;
    await user.click(screen.getByRole("button", { name: "Exportar CSV" }));
    expect(await screen.findByText("Escolha um período menor.")).toBeDefined();
  });
});
