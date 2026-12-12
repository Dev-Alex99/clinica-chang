// @ts-check
import { field, nodeType } from "./ast-fields.mjs";
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

/**
 * A JSX opening element for the DOM's `<form>` (not the kit's `<Form>`).
 *
 * @param {unknown} node
 * @returns {boolean}
 */
function isFormElement(node) {
  const name = field(node, "name");
  return nodeType(name) === "JSXIdentifier" && field(name, "name") === "form";
}

/**
 * Whether the opening element says `noValidate`, bare or with any value but `{false}`.
 *
 * @param {unknown} node
 * @returns {boolean}
 */
function disablesNativeValidation(node) {
  const attributes = field(node, "attributes");
  if (!Array.isArray(attributes)) return false;
  return attributes.some((attribute) => {
    if (nodeType(attribute) !== "JSXAttribute") return false;
    if (field(field(attribute, "name"), "name") !== "noValidate") return false;
    const value = field(attribute, "value");
    if (value === null || value === undefined) return true;
    const expression = field(value, "expression");
    return !(nodeType(expression) === "Literal" && field(expression, "value") === false);
  });
}

/** @type {import("eslint").Rule.RuleModule} */
export const formNoNativeValidation = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forms validate with the app's pt-BR messages: use `Form` (src/components/ui/form.tsx) or say `noValidate`; the browser's bubbles follow its language. Legacy files are frozen at their recorded count.",
    },
    schema: [
      {
        type: "object",
        properties: { legacy: legacyAllowanceSchema },
        additionalProperties: false,
      },
    ],
    messages: {
      nativeValidation:
        "Use `Form` from `@/components/ui/form` (pt-BR errors next to each field, focus on the first one); a raw `<form>` must say `noValidate`, or the browser shows its own English bubbles.",
      legacyGrew:
        "This file has {{count}} `<form>` without `noValidate` but its allowance is {{allowed}}. Use `Form` from `@/components/ui/form` instead of adding one.",
      legacyShrank:
        "This file now has {{count}} `<form>` without `noValidate` (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
    },
  },
  create(context) {
    const [options] = context.options;
    /** @type {Record<string, number>} */
    const legacy = options?.legacy ?? {};
    const allowed = legacy[relativeLintPath(context.cwd, context.filename)] ?? 0;
    /** @type {import("estree").Node[]} */
    const findings = [];

    return {
      /** @param {import("estree").Node} node a JSXOpeningElement, which estree does not type */
      JSXOpeningElement(node) {
        if (isFormElement(node) && !disablesNativeValidation(node)) findings.push(node);
      },
      "Program:exit"(program) {
        const total = findings.length;
        if (total > allowed) {
          for (const node of findings) {
            context.report({
              node,
              messageId: allowed > 0 ? "legacyGrew" : "nativeValidation",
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
