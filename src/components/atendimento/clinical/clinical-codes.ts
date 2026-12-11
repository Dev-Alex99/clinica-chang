/** The CID-10 and CIAP-2 codes of a prontuário draft, and the moves the code search makes. */

export type CodeSystem = "CID10" | "CIAP2";

export const CODE_SYSTEM_LABELS: Readonly<Record<CodeSystem, string>> = {
  CID10: "CID-10",
  CIAP2: "CIAP-2",
};

export interface ClinicalCodes {
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
}

export interface CodeChip {
  readonly system: CodeSystem;
  readonly code: string;
  readonly isPrimary: boolean;
}

/** The chips in the order they are shown; the last one is what Backspace removes. */
export function codeChips(codes: ClinicalCodes): readonly CodeChip[] {
  return [
    ...(codes.primaryCid10Code === null
      ? []
      : [{ system: "CID10" as const, code: codes.primaryCid10Code, isPrimary: true }]),
    ...codes.secondaryCid10Codes.map((code) => ({
      system: "CID10" as const,
      code,
      isPrimary: false,
    })),
    ...codes.ciap2Codes.map((code) => ({ system: "CIAP2" as const, code, isPrimary: false })),
  ];
}

/**
 * Adds a code. A CID-10 becomes the principal when there is none or when `asPrimary`
 * (the old principal then stays as a secondary); otherwise it is a secondary.
 */
export function addCode(
  codes: ClinicalCodes,
  system: CodeSystem,
  code: string,
  asPrimary: boolean,
): ClinicalCodes {
  if (system === "CIAP2") {
    return codes.ciap2Codes.includes(code)
      ? codes
      : { ...codes, ciap2Codes: [...codes.ciap2Codes, code] };
  }
  if (codes.primaryCid10Code === code) {
    return codes;
  }
  if (codes.primaryCid10Code === null || asPrimary) {
    const demoted = codes.primaryCid10Code === null ? [] : [codes.primaryCid10Code];
    return {
      ...codes,
      primaryCid10Code: code,
      secondaryCid10Codes: [...demoted, ...codes.secondaryCid10Codes.filter((c) => c !== code)],
    };
  }
  return codes.secondaryCid10Codes.includes(code)
    ? codes
    : { ...codes, secondaryCid10Codes: [...codes.secondaryCid10Codes, code] };
}

export function removeCode(codes: ClinicalCodes, chip: CodeChip): ClinicalCodes {
  if (chip.system === "CIAP2") {
    return { ...codes, ciap2Codes: codes.ciap2Codes.filter((c) => c !== chip.code) };
  }
  if (chip.isPrimary) {
    return { ...codes, primaryCid10Code: null };
  }
  return {
    ...codes,
    secondaryCid10Codes: codes.secondaryCid10Codes.filter((c) => c !== chip.code),
  };
}
