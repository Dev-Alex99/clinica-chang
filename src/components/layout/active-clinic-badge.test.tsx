import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseClinicId } from "@/db/clinic-id";
import { ActiveClinicBadge } from "./active-clinic-badge";

const CLINIC_ID = parseClinicId("0190a1b2-c3d4-7e5f-8a9b-00000000000a");

describe("ActiveClinicBadge", () => {
  it("gives a member of one clinic a way to the invitation form", () => {
    render(
      <ActiveClinicBadge
        clinic={{ clinicId: CLINIC_ID, displayName: "Clínica Aurora", canSwitchClinic: false }}
      />,
    );

    expect(screen.getByText("Clínica Aurora")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Convites" }).getAttribute("href")).toBe(
      "/selecionar-clinica",
    );
  });

  it("offers a member of several clinics to switch, on the same page that takes invitations", () => {
    render(
      <ActiveClinicBadge
        clinic={{ clinicId: CLINIC_ID, displayName: "Clínica Aurora", canSwitchClinic: true }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Trocar clínica / Convites" }).getAttribute("href"),
    ).toBe("/selecionar-clinica");
  });
});
