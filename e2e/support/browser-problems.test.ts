import { describe, expect, it } from "vitest";
import { BrowserProblems } from "./browser-problems";

describe("BrowserProblems", () => {
  it("reports a native confirm, alert or prompt", () => {
    const problems = new BrowserProblems();

    expect(problems.recordDialog("confirm", "Descartar?")).toBe(true);
    problems.recordDialog("alert", "Salvo");

    expect(problems.report()).toBe(
      "native confirm() dialog: Descartar?\nnative alert() dialog: Salvo",
    );
  });

  it("lets the beforeunload prompt through", () => {
    const problems = new BrowserProblems();

    expect(problems.recordDialog("beforeunload", "")).toBe(false);

    expect(problems.problems).toEqual([]);
  });

  it("reports uncaught page errors and console errors, not other console messages", () => {
    const problems = new BrowserProblems();

    problems.recordPageError("TypeError: x is undefined");
    problems.recordConsole("error", "Warning: Each child in a list should have a unique key");
    problems.recordConsole("warning", "Deprecated API");
    problems.recordConsole("log", "hello");

    expect(problems.problems.map((problem) => problem.kind)).toEqual(["pageerror", "console"]);
  });

  it("accepts 4xx responses the app handles, but not 5xx", () => {
    const problems = new BrowserProblems();

    problems.recordConsole(
      "error",
      "Failed to load resource: the server responded with a status of 409 (Conflict)",
    );
    problems.recordConsole(
      "error",
      "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
    );

    expect(problems.problems).toEqual([
      {
        kind: "console",
        message:
          "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
      },
    ]);
  });

  it("reports a dialog that closed and left the focus on <body>", () => {
    const problems = new BrowserProblems();

    problems.recordLostFocus("Confirmar estorno");

    expect(problems.report()).toBe(
      'focus lost to <body> after closing the dialog "Confirmar estorno"',
    );
  });

  it("accepts an error the test declared it provokes", () => {
    const problems = new BrowserProblems();
    problems.expect(/ChunkLoadError/);

    problems.recordPageError("ChunkLoadError: Loading chunk 7 failed");

    expect(problems.problems).toEqual([]);
  });
});
