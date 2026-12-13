import { describe, expect, it } from "vitest";
import { DATE_TEXT } from "./date-time-text";

describe("DATE_TEXT.mask", () => {
  it("pads a pasted one-digit day and month written with separators", () => {
    expect(DATE_TEXT.mask("5/10/1980")).toBe("05/10/1980");
    expect(DATE_TEXT.mask("5-10-1980")).toBe("05/10/1980");
    expect(DATE_TEXT.mask("5/1/1980")).toBe("05/01/1980");
    expect(DATE_TEXT.mask("15.3.2024")).toBe("15/03/2024");
  });

  it("keeps a two-digit year incomplete rather than guessing the century", () => {
    const masked = DATE_TEXT.mask("05-10-80");

    expect(masked).toBe("05/10/80");
    expect(DATE_TEXT.parse(masked)).toBe("");
    expect(DATE_TEXT.problem(masked, undefined, undefined)).toBe(
      "Data incompleta: use o formato dd/mm/aaaa.",
    );
  });

  it("keeps the meaning of a pasted ISO date", () => {
    expect(DATE_TEXT.mask("1980-05-10")).toBe("10/05/1980");
  });

  it("masks plain digits as dd/mm/aaaa", () => {
    expect(DATE_TEXT.mask("10051980")).toBe("10/05/1980");
    expect(DATE_TEXT.mask("1005")).toBe("10/05");
  });

  it("does not pad while the user deletes, so a backspace inside the date is not undone", () => {
    expect(DATE_TEXT.mask("10/5/1980", { pad: false })).toBe("10/51/980");
  });
});
