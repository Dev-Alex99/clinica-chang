import { describe, expect, it } from "vitest";
import { parseVitestMaxWorkers } from "./vitest-workers";

describe("parseVitestMaxWorkers", () => {
  it.each([undefined, "", "   ", "\t\n"])("returns undefined when unset or blank (%j)", (raw) => {
    expect(parseVitestMaxWorkers(raw)).toBeUndefined();
  });

  it.each([
    ["1", 1],
    ["3", 3],
    [" 4 ", 4],
    ["16", 16],
  ])("parses positive integer %j as %d", (raw, expected) => {
    expect(parseVitestMaxWorkers(raw)).toBe(expected);
  });

  it.each([
    ["zero", "0"],
    ["multiple zeros", "00"],
    ["negative integer", "-1"],
    ["decimal number", "2.5"],
    ["trailing text", "3workers"],
    ["non-numeric text", "abc"],
    ["percentage string", "50%"],
    ["plus sign", "+3"],
    ["unsafe huge integer", "999999999999999999999999"],
  ])("rejects %s (%j) with a clear error", (_label, raw) => {
    expect(() => parseVitestMaxWorkers(raw)).toThrow(/VITEST_MAX_WORKERS/);
  });
});
