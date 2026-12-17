import { describe, expect, it } from "vitest";
import { isValidCpf } from "../../src/lib/validators/br";
import { fakeCpf, fakePatients } from "./fake-patients";

describe("rehearsal fake patients", () => {
  it("draws CPFs the app accepts, in the 000 range nobody is given", () => {
    for (let run = 0; run < 200; run += 1) {
      const cpf = fakeCpf();
      expect(cpf).toMatch(/^000\d{8}$/);
      expect(isValidCpf(cpf)).toBe(true);
    }
  });

  it("matches a worked example of the check digits", () => {
    // 000.000.001-91: first digit 9, second 1 (Mod-11 by hand).
    expect(fakeCpf(() => 0)).toBe("00000000191");
  });

  it("names the patients as rehearsal patients of this run", () => {
    const [first, second] = fakePatients("K3J9X");
    expect(first.fullName).toBe("Paciente Ensaio 01 K3J9X");
    expect(second.fullName).toBe("Paciente Ensaio 02 K3J9X");
    expect(first.cpf).not.toBe(second.cpf);
  });
});
