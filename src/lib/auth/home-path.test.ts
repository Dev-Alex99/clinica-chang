import { describe, expect, it } from "vitest";
import { homePathFor } from "./home-path";

describe("homePathFor (spec 05, D3 and D-C)", () => {
  it.each([
    [["SECRETARY"], "/recepcao"],
    [["DOCTOR"], "/atendimento"],
    [["PSYCHOLOGIST"], "/atendimento"],
    [["ADMIN"], "/admin"],
    [["ADMIN", "DOCTOR"], "/atendimento"],
    [["ADMIN", "PSYCHOLOGIST"], "/atendimento"],
    [["ADMIN", "SECRETARY"], "/recepcao"],
    [["SECRETARY", "DOCTOR"], "/atendimento"],
  ] as const)("lands %j on %s", (roles, path) => {
    expect(homePathFor(roles)).toBe(path);
  });

  it("sends an account with no role back to the login", () => {
    expect(homePathFor([])).toBe("/login");
  });
});
