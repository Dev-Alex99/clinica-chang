import { describe, expect, it } from "vitest";
import { assertRehearsalSession } from "./rehearsal-guard";

const CLINIC_ID = "01a281f3-8c52-7e66-8581-ff05a099728f";

function me(displayName: string, roles: readonly string[], canSwitchClinic = false) {
  return {
    actor: { roles },
    clinic: { id: CLINIC_ID, displayName, canSwitchClinic },
  };
}

describe("rehearsal clinic guard", () => {
  it("lets a rehearsal account in the rehearsal clinic through, with its clinic id", () => {
    expect(assertRehearsalSession(me("Clínica Ensaio CuraDesk", ["DOCTOR"]), "DOCTOR")).toBe(
      CLINIC_ID,
    );
  });

  it("refuses a session in any other clinic, even one with a similar name", () => {
    for (const name of ["Clínica Chang", "Clínica Ensaio CuraDesk ", "clínica ensaio curadesk"]) {
      expect(() => assertRehearsalSession(me(name, ["DOCTOR"]), "DOCTOR")).toThrow(
        /Refusing to rehearse/,
      );
    }
  });

  it("refuses an account that also works in another clinic", () => {
    expect(() =>
      assertRehearsalSession(me("Clínica Ensaio CuraDesk", ["ADMIN"], true), "ADMIN"),
    ).toThrow(/Refusing to rehearse/);
  });

  it("refuses an account without the role it is meant to play", () => {
    expect(() =>
      assertRehearsalSession(me("Clínica Ensaio CuraDesk", ["SECRETARY"]), "ADMIN"),
    ).toThrow("Refusing to rehearse: the ADMIN account does not hold ADMIN.");
  });

  it("refuses an answer that is not a session", () => {
    expect(() => assertRehearsalSession({ error: "Não autenticado" }, "DOCTOR")).toThrow();
  });
});
