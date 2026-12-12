// @ts-check
import { field, nodeType } from "./ast-fields.mjs";

const NATIVE_TYPES = new Set(["date", "time", "datetime-local"]);

/**
 * The string a JSX attribute is set to (`type="date"` or `type={"date"}`), if it is a literal.
 *
 * @param {unknown} attribute
 * @returns {unknown}
 */
function literalValue(attribute) {
  const value = field(attribute, "value");
  if (nodeType(value) === "Literal") return field(value, "value");
  if (nodeType(value) !== "JSXExpressionContainer") return undefined;
  const expression = field(value, "expression");
  return nodeType(expression) === "Literal" ? field(expression, "value") : undefined;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noNativeDateInput = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Dates and times are typed through `DateField`/`TimeField` (src/components/ui/date-field.tsx): the browser's pickers follow its language (mm/dd/yyyy, AM/PM in an English one).",
    },
    schema: [],
    messages: {
      nativeDateInput:
        'Use `DateField` or `TimeField` from `@/components/ui/date-field` (dd/mm/aaaa and 24 h in any browser), not `type="{{type}}"`.',
    },
  },
  create(context) {
    return {
      /** @param {import("estree").Node} node a JSXAttribute, which estree does not type */
      JSXAttribute(node) {
        if (field(field(node, "name"), "name") !== "type") return;
        const type = literalValue(node);
        if (typeof type === "string" && NATIVE_TYPES.has(type)) {
          context.report({ node, messageId: "nativeDateInput", data: { type } });
        }
      },
    };
  },
};
