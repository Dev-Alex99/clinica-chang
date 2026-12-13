import { describe, expect, it } from "vitest";
import { updatePatientSchema } from "./patient-schemas";

describe("birth date validation", () => {
  it("names the earliest year accepted when the date is before it", () => {
    const result = updatePatientSchema.safeParse({ birthDate: "1850-01-01" });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "Data de nascimento deve ser a partir de 1900.",
    );
  });

  it("accepts 1 January of the earliest year", () => {
    expect(updatePatientSchema.safeParse({ birthDate: "1900-01-01" }).success).toBe(true);
  });
});
