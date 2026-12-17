import { randomInt } from "node:crypto";

/** A CPF's two check digits for its first nine (Mod-11, as `isValidCpf` checks them). */
function cpfCheckDigit(digits: readonly number[]): number {
  const weightStart = digits.length + 1;
  const sum = digits.reduce((total, digit, index) => total + digit * (weightStart - index), 0);
  const remainder = (sum * 10) % 11;
  return remainder === 10 ? 0 : remainder;
}

/**
 * A CPF that passes the app's validator (format and check digits) for a fake patient. It starts
 * with "000", a range the Receita Federal does not hand out to people, so it is very unlikely to
 * be anyone's; each run draws new digits because the clinic refuses a CPF twice.
 */
export function fakeCpf(random: (max: number) => number = randomInt): string {
  const base: number[] = [0, 0, 0, ...Array.from({ length: 6 }, () => random(10))];
  if (!base.some((digit) => digit !== 0)) {
    base[8] = 1;
  }
  const first = cpfCheckDigit(base);
  const second = cpfCheckDigit([...base, first]);
  return [...base, first, second].join("");
}

/** Tells this run's patients from earlier rehearsals' (`Paciente Ensaio 01 K3J9X`). */
export function rehearsalRunTag(now: Date = new Date()): string {
  return now.getTime().toString(36).slice(-5).toUpperCase();
}

export interface FakePatient {
  readonly fullName: string;
  readonly cpf: string;
  /** `dd/mm/aaaa`, as the pre-cadastro form takes it. */
  readonly birthDate: string;
  readonly phone: string;
}

/** The run's patients: obviously fake names, format-valid CPFs and a placeholder phone. */
export function fakePatients(runTag: string): readonly [FakePatient, FakePatient] {
  return [
    {
      fullName: `Paciente Ensaio 01 ${runTag}`,
      cpf: fakeCpf(),
      birthDate: "15/03/1985",
      phone: "71900000001",
    },
    {
      fullName: `Paciente Ensaio 02 ${runTag}`,
      cpf: fakeCpf(),
      birthDate: "20/08/1992",
      phone: "71900000002",
    },
  ];
}
