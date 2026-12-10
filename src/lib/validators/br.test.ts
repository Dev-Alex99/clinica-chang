import { describe, expect, it } from "vitest";
import {
  cnsSchema,
  cpfSchema,
  formatCns,
  formatCnpj,
  formatCpf,
  isValidCnpj,
  isValidCns,
  isValidCpf,
  stripNonDigits,
} from "./br";

function buildDefinitiveCns(pis: string): string {
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum += (pis.charCodeAt(i) - 48) * (15 - i);
  }
  const remainder = sum % 11;
  let dv = 11 - remainder;
  if (dv === 11) {
    dv = 0;
  }
  if (dv === 10) {
    const adjustedDv = 11 - ((sum + 2) % 11);
    return `${pis}001${adjustedDv}`;
  }
  return `${pis}000${dv}`;
}

describe("Brazilian document validators (CPF & CNS)", () => {
  describe("stripNonDigits", () => {
    it("removes punctuation and whitespace", () => {
      expect(stripNonDigits("123.456.789-01")).toBe("12345678901");
      expect(stripNonDigits("700 0000 0000 0007")).toBe("700000000000007");
    });
  });

  describe("isValidCpf", () => {
    it("accepts valid unformatted and formatted CPFs", () => {
      expect(isValidCpf("52998224725")).toBe(true);
      expect(isValidCpf("529.982.247-25")).toBe(true);
      expect(isValidCpf("11144477735")).toBe(true);
      expect(isValidCpf("111.444.777-35")).toBe(true);
    });

    it("rejects repeated-digit CPFs", () => {
      for (let d = 0; d <= 9; d += 1) {
        expect(isValidCpf(String(d).repeat(11))).toBe(false);
      }
    });

    it("rejects CPFs with invalid check digits or wrong length", () => {
      expect(isValidCpf("52998224724")).toBe(false);
      expect(isValidCpf("52998224715")).toBe(false);
      expect(isValidCpf("1234567890")).toBe(false);
      expect(isValidCpf("123456789012")).toBe(false);
      expect(isValidCpf("")).toBe(false);
    });
  });

  describe("formatCpf & cpfSchema", () => {
    it("formats an 11-digit CPF", () => {
      expect(formatCpf("52998224725")).toBe("529.982.247-25");
      expect(formatCpf("invalid")).toBe("invalid");
    });

    it("normalizes valid CPF to 11 digits via Zod schema", () => {
      const result = cpfSchema.safeParse("529.982.247-25");
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe("52998224725");
      }
    });

    it("returns pt-BR validation error for invalid CPF", () => {
      const result = cpfSchema.safeParse("111.111.111-11");
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe("CPF inválido");
      }
    });
  });

  describe("isValidCns", () => {
    it("accepts valid definitive CNS numbers starting with 1 or 2 (standard 000 branch)", () => {
      // Standard dv in 1..9
      const cns1 = buildDefinitiveCns("12345678901");
      expect(cns1.slice(11, 14)).toBe("000");
      expect(isValidCns(cns1)).toBe(true);
      expect(isValidCns(formatCns(cns1))).toBe(true);

      // Leading 2
      const cns2 = buildDefinitiveCns("20000000001");
      expect(isValidCns(cns2)).toBe(true);
    });

    it("accepts valid definitive CNS numbers hitting dv === 0 and dv === 10 (001 branch)", () => {
      // Find deterministic PIS values for dv === 0 (sum % 11 === 0) and dv === 10 (sum % 11 === 1)
      // PIS "10000000004": 1*15 + 4*5 = 35 -> 35 % 11 = 2 (dv = 9)
      // PIS "10000000007": 1*15 + 7*5 = 50 -> 50 % 11 = 6 (dv = 5)
      // PIS "10000000008": 1*15 + 8*5 = 55 -> 55 % 11 = 0 (dv = 0)
      const cnsDvZero = buildDefinitiveCns("10000000008");
      expect(cnsDvZero).toBe("100000000080000");
      expect(isValidCns(cnsDvZero)).toBe(true);

      // PIS "10000000016": 1*15 + 1*6 + 6*5 = 51; let's check "10000000017": 15 + 6 + 35 = 56 -> 56 % 11 = 1 (dv = 10 -> 001 + 8)
      const cnsDvTen = buildDefinitiveCns("10000000017");
      expect(cnsDvTen).toBe("100000000170018");
      expect(isValidCns(cnsDvTen)).toBe(true);
    });

    it("accepts valid provisional CNS numbers starting with 7, 8, or 9", () => {
      // 7*15 + 5*1 = 110 -> 110 % 11 === 0
      expect(isValidCns("700000000000005")).toBe(true);
      expect(isValidCns("700 0000 0000 0005")).toBe(true);
      // 8*15 + 1*1 = 121 -> 121 % 11 === 0
      expect(isValidCns("800000000000001")).toBe(true);
      // 9*15 + 8*1 = 143 -> 143 % 11 === 0
      expect(isValidCns("900000000000008")).toBe(true);
    });

    it("rejects CNS numbers with invalid check digits, invalid prefixes, or wrong length", () => {
      expect(isValidCns("700000000000004")).toBe(false);
      expect(isValidCns("100000000080001")).toBe(false);
      expect(isValidCns("100000000170008")).toBe(false);
      expect(isValidCns("300000000000000")).toBe(false);
      expect(isValidCns("000000000000000")).toBe(false);
      expect(isValidCns("70000000000000")).toBe(false);
      expect(isValidCns("")).toBe(false);
    });
  });

  describe("formatCns & cnsSchema", () => {
    it("formats a 15-digit CNS", () => {
      expect(formatCns("700000000000005")).toBe("700 0000 0000 0005");
      expect(formatCns("short")).toBe("short");
    });

    it("normalizes valid CNS to 15 digits via Zod schema", () => {
      const result = cnsSchema.safeParse("700 0000 0000 0005");
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe("700000000000005");
      }
    });

    it("returns pt-BR validation error for invalid CNS", () => {
      const result = cnsSchema.safeParse("123456789012345");
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe("CNS inválido");
      }
    });
  });
});

describe("CNPJ", () => {
  it("accepts CNPJs with valid check digits, formatted or not", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11444777000161")).toBe(true);
  });

  it("rejects wrong check digits, wrong lengths and repeated digits", () => {
    expect(isValidCnpj("11.222.333/0001-82")).toBe(false);
    expect(isValidCnpj("1122233300018")).toBe(false);
    expect(isValidCnpj("00.000.000/0000-00")).toBe(false);
  });

  it("formats 14 digits as 00.000.000/0000-00", () => {
    expect(formatCnpj("11444777000161")).toBe("11.444.777/0001-61");
    expect(formatCnpj("123")).toBe("123");
  });
});
