import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/client/api-fetch";
import { rememberActiveClinic, resetClinicContextForTests } from "@/lib/client/clinic-context";
import { ClinicContextChangedDialog } from "./clinic-context-changed-dialog";

const TAB_CLINIC = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const SESSION_CLINIC = "0190a1b2-c3d4-7e5f-8a9b-ffffffffffff";

/** Fake of a mutating endpoint behind the tenant seam: it only accepts the session's clinic. */
function stubClinicGuardedApi(): { readonly sentClinicIds: Array<string | null> } {
  const sentClinicIds: Array<string | null> = [];
  vi.stubGlobal("fetch", (_input: string, init?: RequestInit) => {
    const clinicId = new Headers(init?.headers).get("X-Clinic-Id");
    sentClinicIds.push(clinicId);
    const isMutation = (init?.method ?? "GET") !== "GET";
    if (isMutation && clinicId !== SESSION_CLINIC) {
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: "CLINIC_CONTEXT_CHANGED",
              message:
                "A clínica ativa foi alterada em outra aba. Recarregue a página para continuar.",
            },
          },
          { status: 409 },
        ),
      );
    }
    return Promise.resolve(Response.json({ data: { ok: true } }, { status: 201 }));
  });
  return { sentClinicIds };
}

describe("ClinicContextChangedDialog", () => {
  afterEach(() => {
    resetClinicContextForTests();
  });

  it("asks to reload, in pt-BR, when a save from this tab hits another clinic", async () => {
    const api = stubClinicGuardedApi();
    rememberActiveClinic(TAB_CLINIC);
    const reload = vi.fn();
    render(<ClinicContextChangedDialog onReload={reload} />);
    expect(screen.queryByRole("dialog")).toBeNull();

    const response = await apiFetch("/api/v1/patients", { method: "POST", body: "{}" });

    expect(response.status).toBe(409);
    expect(api.sentClinicIds).toEqual([TAB_CLINIC]);
    const dialog = await screen.findByRole("dialog", { name: "A clínica ativa mudou" });
    expect(dialog.textContent).toContain("Nada foi salvo");

    await userEvent.setup().click(screen.getByRole("button", { name: "Recarregar página" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stays closed when the tab's clinic is still the active one", async () => {
    const api = stubClinicGuardedApi();
    rememberActiveClinic(SESSION_CLINIC);
    render(<ClinicContextChangedDialog onReload={vi.fn()} />);

    const response = await apiFetch("/api/v1/patients", { method: "PATCH", body: "{}" });
    await apiFetch("/api/v1/patients");

    expect(response.status).toBe(201);
    // Reads carry no clinic header: only mutations are guarded.
    expect(api.sentClinicIds).toEqual([SESSION_CLINIC, null]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
