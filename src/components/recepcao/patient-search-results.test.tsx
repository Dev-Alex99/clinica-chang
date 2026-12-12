import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PatientPicker } from "./agenda-panel-patient-picker";
import { CATALOG } from "./agenda-panel.fixtures";
import { WalkInDialog } from "./queue-board-walk-in";
import type { PatientListItemDto } from "./types";

const ANTONIO: PatientListItemDto = {
  id: "patient-1",
  cpf: "23589140704",
  cns: null,
  fullName: "Antônio Gonçalves",
  socialName: null,
  birthDate: "1980-04-02",
  biologicalSex: "MALE",
  motherName: "Maria Gonçalves",
  phone: "71998887766",
  phoneIsWhatsapp: false,
  addressCity: null,
  addressUf: null,
  isActive: true,
};

const NO_CPF: PatientListItemDto = {
  ...ANTONIO,
  id: "patient-2",
  fullName: "Bia Sem CPF",
  cpf: null,
};

/** Serves `patients` for any search term but `emptyFor`, which finds nobody. */
function stubPatientSearch(patients: readonly PatientListItemDto[], emptyFor?: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const found = url.searchParams.get("q") === emptyFor ? [] : patients;
      return new Response(JSON.stringify({ data: found }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

const WALK_IN_PREFILL = {
  patientId: "",
  patientLabel: "",
  professionalId: "",
  specialtyId: "",
  roomId: "",
  referralId: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Patient pickers of the reception (qa 06/06, F14)", () => {
  it("shows the CPF formatted in the agenda picker, and the phone when there is no CPF", async () => {
    stubPatientSearch([ANTONIO, NO_CPF]);
    render(<PatientPicker picked={null} onPick={() => undefined} />);

    expect(await screen.findByText("235.891.407-04")).toBeTruthy();
    expect(screen.getByText("(71) 99888-7766")).toBeTruthy();
    expect(screen.queryByText("23589140704")).toBeNull();
  });

  it("asks for at least 6 CPF digits when a shorter CPF finds nobody in the agenda picker", async () => {
    stubPatientSearch([ANTONIO], "23589");
    const user = userEvent.setup();
    render(<PatientPicker picked={null} onPick={() => undefined} />);
    await screen.findByText("235.891.407-04");

    await user.type(screen.getByRole("searchbox", { name: /Paciente/ }), "23589");
    expect(await screen.findByText("Digite pelo menos 6 dígitos do CPF")).toBeTruthy();
  });

  it("says nobody was found when a name finds nobody in the agenda picker", async () => {
    stubPatientSearch([ANTONIO], "Zuleica");
    const user = userEvent.setup();
    render(<PatientPicker picked={null} onPick={() => undefined} />);
    await screen.findByText("235.891.407-04");

    await user.type(screen.getByRole("searchbox", { name: /Paciente/ }), "Zuleica");
    expect(await screen.findByText("Nenhum paciente encontrado.")).toBeTruthy();
  });

  it("shows the CPF formatted in the walk-in check-in and asks for 6 digits", async () => {
    stubPatientSearch([ANTONIO], "235.8");
    const user = userEvent.setup();
    render(
      <WalkInDialog
        catalog={CATALOG}
        prefill={WALK_IN_PREFILL}
        onClose={() => undefined}
        onCheckedIn={() => undefined}
      />,
    );

    expect(await screen.findByText("235.891.407-04")).toBeTruthy();
    expect(screen.queryByText("23589140704")).toBeNull();

    await user.type(screen.getByRole("searchbox", { name: /Paciente/ }), "235.8");
    expect(await screen.findByText("Digite pelo menos 6 dígitos do CPF")).toBeTruthy();
  });
});
