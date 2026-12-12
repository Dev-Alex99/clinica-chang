import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ClinicPicker } from "./clinic-picker";

const CLINIC_A = {
  clinicId: "0190a1b2-c3d4-7e5f-8a9b-00000000000a",
  displayName: "Clínica Aurora",
};
const CLINIC_B = {
  clinicId: "0190a1b2-c3d4-7e5f-8a9b-00000000000b",
  displayName: "Clínica Boa Vista",
};

const selectBodySchema = z.object({ clinicId: z.string() });

/** Fake of POST /api/auth/active-clinic: the user belongs to A (as ADMIN without MFA) and B. */
function stubActiveClinicApi(): { readonly selected: string[] } {
  const selected: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input !== "/api/auth/active-clinic" || init?.method !== "POST") {
      return Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
    }
    const { clinicId } = selectBodySchema.parse(JSON.parse(String(init.body)));
    if (clinicId !== CLINIC_A.clinicId && clinicId !== CLINIC_B.clinicId) {
      return Response.json(
        {
          error: {
            code: "CLINIC_NOT_AVAILABLE",
            message: "Você não tem acesso ativo a esta clínica.",
          },
        },
        { status: 404 },
      );
    }
    selected.push(clinicId);
    const isA = clinicId === CLINIC_A.clinicId;
    return Response.json({
      data: {
        clinic: { id: clinicId, displayName: isA ? CLINIC_A.displayName : CLINIC_B.displayName },
        roles: isA ? ["ADMIN"] : ["SECRETARY"],
        mfaSetupRequired: isA,
      },
    });
  });
  return { selected };
}

describe("ClinicPicker", () => {
  it("lists the user's clinics under the platform name and enters the chosen one", async () => {
    const api = stubActiveClinicApi();
    const navigate = vi.fn();
    render(
      <ClinicPicker
        platformName="Plataforma Teste"
        clinics={[CLINIC_A, CLINIC_B]}
        activeClinicId={null}
        navigate={navigate}
      />,
    );

    expect(screen.getByRole("heading", { name: "Selecione a clínica" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "CuraDesk" })).toBeTruthy();
    expect(screen.getByText(/^Plataforma Teste ·/)).toBeTruthy();

    await userEvent.setup().click(screen.getByRole("button", { name: /Clínica Boa Vista/ }));

    expect(api.selected).toEqual([CLINIC_B.clinicId]);
    expect(navigate).toHaveBeenCalledWith("/");
  });

  it("keeps choosing a clinic and using an invitation code as two separate blocks", () => {
    render(
      <ClinicPicker
        platformName="Plataforma Teste"
        clinics={[CLINIC_A, CLINIC_B]}
        activeClinicId={null}
        navigate={vi.fn()}
      />,
    );

    const picker = screen.getByRole("region", { name: "Selecione a clínica" });
    const invitation = screen.getByRole("region", { name: "Usar código de convite" });
    expect(picker.contains(invitation)).toBe(false);
    expect(invitation.contains(screen.getByLabelText("Código do convite"))).toBe(true);
    expect(picker.contains(screen.getByRole("button", { name: /Clínica Aurora/ }))).toBe(true);
    expect(picker.contains(screen.getByRole("button", { name: "Sair da conta" }))).toBe(true);
  });

  it("sends the user to the MFA enrollment when the chosen clinic requires it", async () => {
    stubActiveClinicApi();
    const navigate = vi.fn();
    render(
      <ClinicPicker
        platformName="Plataforma Teste"
        clinics={[CLINIC_A, CLINIC_B]}
        activeClinicId={CLINIC_B.clinicId}
        navigate={navigate}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Clínica Boa Vista/ }).getAttribute("aria-current"),
    ).toBe("true");
    await userEvent.setup().click(screen.getByRole("button", { name: /Clínica Aurora/ }));

    expect(navigate).toHaveBeenCalledWith("/configurar-mfa");
  });

  it("explains in pt-BR when the clinic is no longer available", async () => {
    stubActiveClinicApi();
    const navigate = vi.fn();
    const removed = {
      clinicId: "0190a1b2-c3d4-7e5f-8a9b-00000000000c",
      displayName: "Clínica Removida",
    };
    render(
      <ClinicPicker
        platformName="Plataforma Teste"
        clinics={[removed]}
        activeClinicId={null}
        navigate={navigate}
      />,
    );

    await userEvent.setup().click(screen.getByRole("button", { name: /Clínica Removida/ }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Você não tem acesso ativo a esta clínica.",
    );
    expect(navigate).not.toHaveBeenCalled();
  });
});
