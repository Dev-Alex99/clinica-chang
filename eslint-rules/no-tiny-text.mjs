// @ts-check
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

/** The smallest text the interface may set, in px (spec 05, D2: `text-xs` is the floor). */
export const MIN_TEXT_PX = 12;

/** Root font size Tailwind's rem values resolve against. */
const ROOT_FONT_PX = 16;

/** An arbitrary Tailwind font size, with or without variants: `text-[11px]`, `sm:text-[0.6rem]`. */
const ARBITRARY_SIZE = /text-\[(\d*\.?\d+)(px|rem)\]/g;

/**
 * How many arbitrary font sizes below the floor a piece of source text holds.
 *
 * @param {string} text
 * @returns {number}
 */
export function countTinyText(text) {
  let count = 0;
  for (const [, value, unit] of text.matchAll(ARBITRARY_SIZE)) {
    const px = Number(value) * (unit === "rem" ? ROOT_FONT_PX : 1);
    if (px < MIN_TEXT_PX) count += 1;
  }
  return count;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noTinyText = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Text is at least 12 px (`text-xs`): no arbitrary `text-[10px]`/`text-[11px]`. Legacy files are frozen at their recorded count.",
    },
    schema: [
      {
        type: "object",
        properties: { legacy: legacyAllowanceSchema },
        additionalProperties: false,
      },
    ],
    messages: {
      tinyText:
        "Text smaller than 12 px is not readable at the desk: use `text-xs` (12 px, metadata only) or `text-sm` (DESIGN.md, Typography).",
      legacyGrew:
        "This file has {{count}} font sizes under 12 px but its allowance is {{allowed}}. Use `text-xs` or `text-sm` instead of adding one.",
      legacyShrank:
        "This file now has {{count}} font sizes under 12 px (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
    },
  },
  create(context) {
    const [options] = context.options;
    /** @type {Record<string, number>} */
    const legacy = options?.legacy ?? {};
    const allowed = legacy[relativeLintPath(context.cwd, context.filename)] ?? 0;
    /**
     * One entry per tiny size, so `pnpm lint:ratchets` counts sizes by counting messages.
     * @type {import("estree").Node[]}
     */
    const findings = [];

    /**
     * @param {import("estree").Node} node
     * @param {string} text
     */
    const scan = (node, text) => {
      for (let index = countTinyText(text); index > 0; index -= 1) findings.push(node);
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
              messageId: allowed > 0 ? "legacyGrew" : "tinyText",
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
