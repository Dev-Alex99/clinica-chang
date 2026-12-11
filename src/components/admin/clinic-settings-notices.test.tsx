import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClinicSettingsScopeNotice, ClinicSettingsSummary } from "./clinic-settings-notices";

describe("clinic settings notices", () => {
  it("tells the admin that settings only affect documents issued from now on", () => {
    render(<ClinicSettingsScopeNotice />);

    expect(
      screen.getByText("As alterações valem apenas para documentos emitidos a partir de agora."),
    ).toBeTruthy();
  });

  it("summarizes the clinic header, omitting an empty CNPJ", () => {
    const { rerender } = render(
      <ClinicSettingsSummary
        clinicName="Clínica Chang"
        city="Pau Brasil/BA"
        cnpj="51.534.778/0001-11"
      />,
    );
    expect(screen.getByText(/Pau Brasil\/BA • CNPJ 51\.534\.778\/0001-11/)).toBeTruthy();

    rerender(<ClinicSettingsSummary clinicName="Clínica Chang" city="Pau Brasil/BA" cnpj="" />);
    expect(screen.queryByText(/CNPJ/)).toBeNull();
  });
});
