import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClinicSettingsScopeNotice } from "./clinic-settings-notices";

describe("clinic settings notices", () => {
  it("tells the admin that settings only affect documents issued from now on", () => {
    render(<ClinicSettingsScopeNotice />);

    expect(
      screen.getByText("As alterações valem apenas para documentos emitidos a partir de agora."),
    ).toBeTruthy();
  });
});
