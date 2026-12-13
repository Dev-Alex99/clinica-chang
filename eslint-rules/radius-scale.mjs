// @ts-check
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

/**
 * The radii DESIGN.md allows (Shapes): `rounded-md` (6 px) on controls, `rounded-lg` (8 px) on
 * panels, dialogs, menus and notices, `rounded-full` on badges, and `rounded-none` to undo one.
 */
const SCALE = new Set(["md", "lg", "full", "none"]);

/**
 * A Tailwind radius class as a whole token, with or without variants and a corner or side:
 * `rounded`, `sm:rounded-2xl`, `rounded-t-xl`, `rounded-[10px]`, `!rounded-xl`, `rounded-sm!`. A
 * token is delimited by whitespace, a string edge or a variant's colon (plus the `!` that makes
 * it important), so `not-rounded-xl-text` is no class.
 */
const RADIUS_CLASS =
  /(?<=^|[\s:]|[\s:]!|^!)rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee))?(?:-([a-z0-9]+|\[[^\]\s]*\]))?(?=!?(?:$|\s))/g;

/**
 * How many radius classes off the DESIGN.md scale a piece of source text holds.
 *
 * @param {string} text
 * @returns {number}
 */
export function countOffScaleRadii(text) {
  let count = 0;
  for (const [, size] of text.matchAll(RADIUS_CLASS)) {
    if (size === undefined || !SCALE.has(size)) count += 1;
  }
  return count;
}

/** @type {import("eslint").Rule.RuleModule} */
export const radiusScale = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Corner radii come from the DESIGN.md scale: `rounded-md`, `rounded-lg` or `rounded-full`. Legacy files are frozen at their recorded count.",
    },
    schema: [
      {
        type: "object",
        properties: { legacy: legacyAllowanceSchema },
        additionalProperties: false,
      },
    ],
    messages: {
      offScale:
        "Radius off the scale: use `rounded-md` (controls), `rounded-lg` (panels, dialogs, menus, notices) or `rounded-full` (badges) (DESIGN.md, Shapes).",
      legacyGrew:
        "This file has {{count}} radii off the scale but its allowance is {{allowed}}. Use `rounded-md`, `rounded-lg` or `rounded-full` instead of adding one.",
      legacyShrank:
        "This file now has {{count}} radii off the scale (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
    },
  },
  create(context) {
    const [options] = context.options;
    /** @type {Record<string, number>} */
    const legacy = options?.legacy ?? {};
    const allowed = legacy[relativeLintPath(context.cwd, context.filename)] ?? 0;
    /**
     * One entry per off-scale radius, so `pnpm lint:ratchets` counts them by counting messages.
     * @type {import("estree").Node[]}
     */
    const findings = [];

    /**
     * @param {import("estree").Node} node
     * @param {string} text
     */
    const scan = (node, text) => {
      for (let index = countOffScaleRadii(text); index > 0; index -= 1) findings.push(node);
    };

    return {
      Literal(node) {
        if (typeof node.value === "string") scan(node, node.value);
      },
      TemplateElement(node) {
        scan(node, node.value.cooked ?? node.value.raw);
      },
      "Program:exit"(program) {
        const total = findings.length;
        if (total > allowed) {
          for (const node of findings) {
            context.report({
              node,
              messageId: allowed > 0 ? "legacyGrew" : "offScale",
              data: { count: total, allowed },
            });
          }
        } else if (total < allowed) {
          context.report({
            node: program,
            loc: { line: 1, column: 0 },
            messageId: "legacyShrank",
            data: { count: total, allowed },
          });
        }
      },
    };
  },
};
