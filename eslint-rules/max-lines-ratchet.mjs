// @ts-check
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

const REGENERATE_HINT = "Run `pnpm lint:ratchets` to record the smaller size.";

/** Same line breaks as ESLint's `SourceCode#lines` (CRLF, CR, LF, LS, PS). */
const LINE_BREAK = new RegExp("\\r\\n|[\\r\\n\\u2028\\u2029]", "u");

/**
 * Counts lines the way ESLint core `max-lines` does with blank lines and comments included:
 * a trailing line break does not open an extra line.
 *
 * @param {string} text
 * @returns {number}
 */
export function countLines(text) {
  const lines = text.split(LINE_BREAK);
  if (lines.length > 1 && lines.at(-1) === "") {
    lines.pop();
  }
  return lines.length;
}

/** @type {import("eslint").Rule.RuleModule} */
export const maxLinesRatchet = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Cap file length: new files use the default cap, legacy oversized files are frozen at their recorded size.",
    },
    schema: [
      {
        type: "object",
        properties: {
          max: { type: "integer", minimum: 1 },
          legacy: legacyAllowanceSchema,
        },
        required: ["max"],
        additionalProperties: false,
      },
    ],
    messages: {
      tooLong:
        "File has {{actual}} lines; the maximum for new files is {{max}}. Split it into smaller modules.",
      legacyGrew:
        "Legacy file has {{actual}} lines but its ratchet cap is {{cap}}. Oversized files may shrink, never grow: extract code instead of adding to it.",
      legacyShrank:
        "Legacy file shrank to {{actual}} lines (cap {{cap}}). " + REGENERATE_HINT,
    },
  },
  create(context) {
    const [options] = context.options;
    const max = Number(options.max);
    /** @type {Record<string, number>} */
    const legacy = options.legacy ?? {};
    const filePath = relativeLintPath(context.cwd, context.filename);

    return {
      Program(node) {
        const actual = countLines(context.sourceCode.text);
        const cap = legacy[filePath];
        const loc = { line: 1, column: 0 };

        if (cap === undefined) {
          if (actual > max) {
            context.report({ node, loc, messageId: "tooLong", data: { actual, max } });
          }
          return;
        }
        if (actual > cap) {
          context.report({ node, loc, messageId: "legacyGrew", data: { actual, cap } });
        } else if (actual < cap) {
          context.report({ node, loc, messageId: "legacyShrank", data: { actual, cap } });
        }
      },
    };
  },
};
