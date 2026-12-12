/**
 * What a browser does that no E2E test may let pass silently: a native dialog (the app asks in
 * its own ConfirmDialog), an uncaught page error, or an error in the console.
 */
export type BrowserProblem =
  | { readonly kind: "dialog"; readonly dialogType: string; readonly message: string }
  | { readonly kind: "pageerror"; readonly message: string }
  | { readonly kind: "console"; readonly message: string };

/**
 * A request the app answered with a 4xx shows up as a console error in Chromium, yet it is the
 * app's own business (a 409 the UI explains, a 401 that re-asks for the password).
 */
const HANDLED_CLIENT_ERROR =
  /^Failed to load resource: the server responded with a status of 4\d\d\b/;

export class BrowserProblems {
  readonly #problems: BrowserProblem[] = [];
  readonly #expected: RegExp[] = [HANDLED_CLIENT_ERROR];

  /** Declares a console or page error this test provokes on purpose. */
  expect(pattern: RegExp): void {
    this.#expected.push(pattern);
  }

  /**
   * Records a native dialog. `beforeunload` is the one prompt the browser allows a page, so it
   * is no problem; returns whether the dialog is one.
   */
  recordDialog(dialogType: string, message: string): boolean {
    if (dialogType === "beforeunload") {
      return false;
    }
    this.#problems.push({ kind: "dialog", dialogType, message });
    return true;
  }

  recordPageError(message: string): void {
    if (!this.#isExpected(message)) {
      this.#problems.push({ kind: "pageerror", message });
    }
  }

  recordConsole(type: string, message: string): void {
    if (type === "error" && !this.#isExpected(message)) {
      this.#problems.push({ kind: "console", message });
    }
  }

  get problems(): readonly BrowserProblem[] {
    return this.#problems;
  }

  /** One line per problem, for the failure message; empty when there is none. */
  report(): string {
    return this.#problems
      .map((problem) =>
        problem.kind === "dialog"
          ? `native ${problem.dialogType}() dialog: ${problem.message}`
          : `${problem.kind}: ${problem.message}`,
      )
      .join("\n");
  }

  #isExpected(message: string): boolean {
    return this.#expected.some((pattern) => pattern.test(message));
  }
}
