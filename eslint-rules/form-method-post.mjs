// @ts-check
import { field, nodeType } from "./ast-fields.mjs";

/**
 * The string a JSX attribute is set to (`method="post"` or `method={"post"}`), if it is a literal.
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

/**
 * `action={undefined}`: no action, so the form posts to its own page.
 *
 * @param {unknown} attribute
 * @returns {boolean}
 */
function isUndefined(attribute) {
  const expression = field(field(attribute, "value"), "expression");
  return nodeType(expression) === "Identifier" && field(expression, "name") === "undefined";
}

/**
 * @param {unknown} attribute
 * @returns {string | undefined}
 */
function attributeName(attribute) {
  if (nodeType(attribute) !== "JSXAttribute") return undefined;
  const name = field(field(attribute, "name"), "name");
  return typeof name === "string" ? name : undefined;
}

/**
 * Whether a DOM `<form>` (not the kit's `<Form>`) can only be sent as a POST with nothing in its
 * address: `method="post"` written as a literal and after every spread, and an `action`, if any,
 * that is a literal without a query.
 *
 * @param {unknown} node a JSXOpeningElement
 * @returns {boolean}
 */
function postsWithoutQuery(node) {
  const attributes = field(node, "attributes");
  if (!Array.isArray(attributes)) return false;
  let posts = false;
  for (const attribute of attributes) {
    if (nodeType(attribute) === "JSXSpreadAttribute") {
      posts = false;
      continue;
    }
    const name = attributeName(attribute);
    if (name === "method") {
      const method = literalValue(attribute);
      posts = typeof method === "string" && method.toLowerCase() === "post";
    } else if (name === "action") {
      if (isUndefined(attribute)) continue;
      const action = literalValue(attribute);
      if (typeof action !== "string" || action.includes("?")) return false;
    }
  }
  return posts;
}

/** @type {import("eslint").Rule.RuleModule} */
export const formMethodPost = {
  meta: {
    type: "problem",
    docs: {
      description:
        'A raw `<form>` says `method="post"`: sent before React hydrates, a form without it is a GET that puts every field (passwords, CPF) in the address bar, the history, the proxy logs and the Referer.',
    },
    schema: [],
    messages: {
      formMethodPost:
        'Use `Form` from `@/components/ui/form`, or give this `<form>` a literal `method="post"` after any spread (and an `action` without a query): sent before React hydrates, a GET form puts its fields, passwords included, in the URL.',
    },
  },
  create(context) {
    return {
      /** @param {import("estree").Node} node a JSXOpeningElement, which estree does not type */
      JSXOpeningElement(node) {
        const name = field(node, "name");
        if (nodeType(name) !== "JSXIdentifier" || field(name, "name") !== "form") return;
        if (!postsWithoutQuery(node)) context.report({ node, messageId: "formMethodPost" });
      },
    };
  },
};
