import { test as base, type BrowserContext } from "@playwright/test";
import { BrowserProblems } from "./browser-problems";
import { LOST_FOCUS_BINDING, watchLostFocus } from "./lost-focus";

export { expect } from "@playwright/test";
export type { APIResponse, Browser, Locator, Page, Request } from "@playwright/test";

/**
 * The `test` of every spec: it watches every context the test opens (the `page` fixture's and
 * those `signIn` creates) and fails the test on a native dialog, an uncaught page error, a
 * console error it did not declare with `browserProblems.expect(...)` (a 401 or 403 included,
 * see `expectRejection`), or a dialog that closed and left the focus on `<body>`.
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
          problems.recordConsole(message.type(), message.text(), message.location().url);
        });
      }

      // The contexts this test opens (`signIn`'s): closed when it ends. Left open, their pages
      // would keep polling into the next tests with sessions that a later login or reset ended,
      // and each poll's 401 would be reported against a test that has nothing to do with it.
      const opened = new Set<BrowserContext>();
      function watchOpened(context: BrowserContext): void {
        opened.add(context);
        watch(context);
      }

      browser.contexts().forEach(watch);
      browser.on("context", watchOpened);
      try {
        await use(problems);
      } finally {
        browser.off("context", watchOpened);
        await Promise.all([...opened].map((context) => context.close().catch(() => undefined)));
      }

      const report = problems.report();
      if (report.length > 0 && testInfo.status === testInfo.expectedStatus) {
        throw new Error(`The browser reported problems during the test:\n${report}`);
      }
    },
    { auto: true },
  ],
});
