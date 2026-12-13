/**
 * What a browser does that no E2E test may let pass silently: a native dialog (the app asks in
 * its own ConfirmDialog), an uncaught page error, an error in the console, or a dialog that
 * closed and left the focus on `<body>`.
 */
export type BrowserProblem =
  | { readonly kind: "dialog"; readonly dialogType: string; readonly message: string }
  | { readonly kind: "lostfocus"; readonly dialogName: string }
  | { readonly kind: "pageerror"; readonly message: string }
  | { readonly kind: "console"; readonly message: string };

/**
 * A request the app answered with a 4xx shows up as a console error in Chromium, yet it is the
 * app's own business (a 409 the UI explains, a 422 next to the field). Not a 401 or a 403: one
 * of those means a screen asked for something its session may not have (a poll still running
 * after "Sair", a page the role cannot open), so a test declares it with `expectRejection`.
 */
const HANDLED_CLIENT_ERROR =
  /^Failed to load resource: the server responded with a status of 4(?!01\b|03\b)\d\d\b/;
const REJECTION = /^Failed to load resource: the server responded with a status of (401|403)\b/;

/** A 401 or 403 a test provokes on purpose, and why. */
interface ExpectedRejection {
  readonly status: 401 | 403;
  readonly url: RegExp;
  readonly reason: string;
}

export class BrowserProblems {
  readonly #problems: BrowserProblem[] = [];
  readonly #expected: RegExp[] = [HANDLED_CLIENT_ERROR];
  readonly #expectedRejections: ExpectedRejection[] = [];

  /** Declares a console or page error this test provokes on purpose. */
  expect(pattern: RegExp): void {
    this.#expected.push(pattern);
  }

  /**
   * Declares a 401 or 403 the flow under test provokes on purpose (a wrong password, a role the
   * server must refuse) for the addresses `url` matches; `reason` names that behaviour.
   */
  expectRejection(status: 401 | 403, url: RegExp, reason: string): void {
    this.#expectedRejections.push({ status, url, reason });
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

  /** `url` is where the message comes from: for a failed request, the request's address. */
  recordConsole(type: string, message: string, url = ""): void {
    if (type !== "error" || this.#isExpected(message) || this.#isExpectedRejection(message, url)) {
      return;
    }
    this.#problems.push({ kind: "console", message: url === "" ? message : `${message} (${url})` });
  }

  /** Records a dialog whose closing left the focus on `<body>` (see `lost-focus.ts`). */
  recordLostFocus(dialogName: string): void {
    this.#problems.push({ kind: "lostfocus", dialogName });
  }

  get problems(): readonly BrowserProblem[] {
    return this.#problems;
  }

  /** One line per problem, for the failure message; empty when there is none. */
  report(): string {
    return this.#problems
      .map((problem) => {
        switch (problem.kind) {
          case "dialog":
            return `native ${problem.dialogType}() dialog: ${problem.message}`;
          case "lostfocus":
            return `focus lost to <body> after closing the dialog "${problem.dialogName}"`;
          default:
            return `${problem.kind}: ${problem.message}`;
        }
      })
      .join("\n");
  }

  #isExpectedRejection(message: string, url: string): boolean {
    const status = REJECTION.exec(message)?.[1];
    return this.#expectedRejections.some(
      (rejection) => String(rejection.status) === status && rejection.url.test(url),
    );
  }

  #isExpected(message: string): boolean {
    return this.#expected.some((pattern) => pattern.test(message));
  }
}
