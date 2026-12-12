import { test as base, type BrowserContext } from "@playwright/test";
import { BrowserProblems } from "./browser-problems";
import { LOST_FOCUS_BINDING, watchLostFocus } from "./lost-focus";

export { expect } from "@playwright/test";
export type { APIResponse, Browser, Locator, Page } from "@playwright/test";

/**
 * The `test` of every spec: it watches every context the test opens (the `page` fixture's and
 * those `signIn` creates) and fails the test on a native dialog, an uncaught page error, a
 * console error it did not declare with `browserProblems.expect(...)`, or a dialog that closed
 * and left the focus on `<body>`.
 */
export const test = base.extend<{ browserProblems: BrowserProblems }>({
  browserProblems: [
    async ({ browser }, use, testInfo) => {
      const problems = new BrowserProblems();
      const watched = new Set<BrowserContext>();

      function watch(context: BrowserContext): void {
        if (watched.has(context)) {
          return;
        }
        watched.add(context);
        // Registered before the context's first page: the protocol keeps the order of calls.
        void context
          .exposeBinding(LOST_FOCUS_BINDING, (_source, dialogName: string) => {
            problems.recordLostFocus(dialogName);
          })
          .catch(() => undefined);
        void context.addInitScript(watchLostFocus).catch(() => undefined);
        context.on("dialog", (dialog) => {
          // A listener takes over the default dismissal: answer it so the page goes on.
          if (problems.recordDialog(dialog.type(), dialog.message())) {
            void dialog.dismiss().catch(() => undefined);
          } else {
            void dialog.accept().catch(() => undefined);
          }
        });
        context.on("weberror", (webError) => {
          problems.recordPageError(webError.error().message);
        });
        context.on("console", (message) => {
          problems.recordConsole(message.type(), message.text());
        });
      }

      browser.contexts().forEach(watch);
      browser.on("context", watch);
      try {
        await use(problems);
      } finally {
        browser.off("context", watch);
      }

      const report = problems.report();
      if (report.length > 0 && testInfo.status === testInfo.expectedStatus) {
        throw new Error(`The browser reported problems during the test:\n${report}`);
      }
    },
    { auto: true },
  ],
});
