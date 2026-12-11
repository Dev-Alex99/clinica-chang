// @ts-check

/** Prefix shared by the project's own rules (the debt ratchets). */
const PROTECTED_PREFIX = "clinica/";

/** Same label syntax ESLint uses for directive comments; the text after ` -- ` is a justification. */
const DIRECTIVE =
  /^\s*(eslint-disable-next-line|eslint-disable-line|eslint-disable|eslint)(?:\s([\s\S]*))?$/u;
const LINE_COMMENT_LABELS = new Set(["eslint-disable-next-line", "eslint-disable-line"]);

/**
 * @param {string} value
 * @returns {string}
 */
function withoutJustification(value) {
  return value.split(/\s-{2,}\s/u)[0] ?? "";
}

/**
 * Why a comment would switch the ratchets off, or `undefined` when it does not.
 *
 * @param {import("estree").Comment} comment
 * @returns {"namedRule" | "blanket" | undefined}
 */
function violation(comment) {
  const match = DIRECTIVE.exec(withoutJustification(comment.value));
  if (!match) return undefined;
  const [, label = "", body = ""] = match;
  if (comment.type === "Line" && !LINE_COMMENT_LABELS.has(label)) return undefined;

  if (label === "eslint") {
    // `/* eslint clinica/max-lines-ratchet: "off" */` reconfigures the rule for this file.
    return body.includes(PROTECTED_PREFIX) ? "namedRule" : undefined;
  }
  const rules = body
    .split(",")
    .map((rule) => rule.trim())
    .filter((rule) => rule.length > 0);
  if (rules.length === 0) return "blanket";
  return rules.some((rule) => rule.startsWith(PROTECTED_PREFIX)) ? "namedRule" : undefined;
}

/**
 * Forbids inline comments that disable or reconfigure the `clinica/*` ratchets, including blanket
 * `eslint-disable` comments, which switch them off too.
 *
 * Each problem is reported before the first column of its line (as `eslint-plugin-eslint-comments`
 * does), ahead of where any directive on that line takes effect, so the offending comment cannot
 * suppress its own report: a file with any such comment always fails.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noRatchetDisable = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid inline comments that disable or reconfigure the clinica/* lint ratchets.",
    },
    schema: [],
    messages: {
      namedRule:
        "Do not disable or reconfigure the clinica/* ratchets with comments. Shrink the file or validate the response instead (CODING_STANDARDS.md §2.4).",
      blanket:
        "Blanket eslint-disable comments also switch off the clinica/* ratchets. Name the specific rules to disable.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const messageId = violation(comment);
          if (!messageId || !comment.loc) continue;
          const { start, end } = comment.loc;
          context.report({
            loc: { start: { line: start.line, column: -1 }, end },
            messageId,
          });
        }
      },
    };
  },
};
