import axe from "axe-core";
import { expect } from "vitest";

/** The impacts the gate refuses, as in `e2e/support/accessibility.ts`. */
const BLOCKING_IMPACTS: ReadonlySet<string> = new Set(["serious", "critical"]);

/**
 * Runs axe (WCAG 2.x A and AA rules) on a rendered component in jsdom and fails on any
 * `serious` or `critical` violation, naming each rule and element. jsdom has no layout, so the
 * rules that measure pixels (colour contrast, target size) are left to the E2E suite.
 */
export async function expectNoSeriousAxeViolations(context: Element): Promise<void> {
  const results = await axe.run(context, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    rules: { "color-contrast": { enabled: false }, "target-size": { enabled: false } },
  });
  const blocking = results.violations
    .filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""))
    .flatMap((violation) =>
      violation.nodes.map((node) => `${violation.impact ?? ""} ${violation.id}: ${node.html}`),
    );
  expect(blocking, `axe violations: ${blocking.join("; ")}`).toEqual([]);
}
