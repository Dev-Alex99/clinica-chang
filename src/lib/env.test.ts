import { describe, expect, it } from "vitest";
import { parseServerEnv } from "./env";

const DATABASE_URL = "postgres://app@localhost:5432/clinica_chang_dev";

describe("server environment", () => {
  it("opens at most 10 database connections per process unless DATABASE_POOL_MAX says otherwise", () => {
    expect(parseServerEnv({ DATABASE_URL }).DATABASE_POOL_MAX).toBe(10);
    expect(parseServerEnv({ DATABASE_URL, DATABASE_POOL_MAX: "" }).DATABASE_POOL_MAX).toBe(10);
    expect(parseServerEnv({ DATABASE_URL, DATABASE_POOL_MAX: "4" }).DATABASE_POOL_MAX).toBe(4);
  });

  it("refuses a pool size that is not a positive integer up to 50", () => {
    for (const value of ["0", "-1", "2.5", "many", "51"]) {
      expect(() => parseServerEnv({ DATABASE_URL, DATABASE_POOL_MAX: value })).toThrow(
        "DATABASE_POOL_MAX",
      );
    }
  });
});
