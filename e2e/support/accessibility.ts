import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** The impacts the doctor-first gate refuses (spec 03, ticket 18). */
const BLOCKING_IMPACTS: ReadonlySet<string> = new Set(["serious", "critical"]);

/**
 * Runs axe (WCAG 2.x A and AA rules) on what `page` shows now, or only inside `scope` (a CSS
 * selector, for a dialog), and fails on any `serious` or `critical` violation, naming each rule
 * and the elements it found.
 */
export async function expectNoSeriousAccessibilityViolations(
  page: Page,
  screen: string,
  scope?: string,
): Promise<void> {
  // Next streams each page's metadata after its content: right after a client-side navigation
  // the document has no <title> for a moment (seen against the production build, 2026-12-16).
  // Judge the page once it has one; a page that never gets a title still fails here.
  await expect(page, `the document title on ${screen}`).toHaveTitle(/\S/);
  const builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
    "wcag22aa",
  ]);
  const results = await (scope === undefined ? builder : builder.include(scope)).analyze();
  const blocking = results.violations
    .filter(
      (violation) =>
        violation.impact !== undefined &&
        violation.impact !== null &&
        BLOCKING_IMPACTS.has(violation.impact),
    )
    .flatMap((violation) =>
      violation.nodes.map(
        (node) => `${violation.impact ?? ""} ${violation.id}: ${node.html.slice(0, 200)}`,
      ),
    );
  expect.soft(blocking, `axe on ${screen}`).toEqual([]);
}
