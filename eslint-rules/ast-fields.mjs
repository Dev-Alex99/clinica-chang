// @ts-check

/**
 * Reads an AST property without trusting estree's types, which do not cover TypeScript nodes.
 *
 * @param {unknown} node
 * @param {string} key
 * @returns {unknown}
 */
export function field(node, key) {
  return typeof node === "object" && node !== null && key in node
    ? /** @type {Record<string, unknown>} */ (node)[key]
    : undefined;
}

/**
 * @param {unknown} node
 * @returns {string | undefined}
 */
export function nodeType(node) {
  const type = field(node, "type");
  return typeof type === "string" ? type : undefined;
}

/**
 * @param {unknown} node
 * @returns {string | undefined}
 */
export function identifierName(node) {
  if (nodeType(node) !== "Identifier") return undefined;
  const name = field(node, "name");
  return typeof name === "string" ? name : undefined;
}

/**
 * Name of a non-computed member access (`a.b` -> "b").
 *
 * @param {unknown} node
 * @returns {string | undefined}
 */
export function memberPropertyName(node) {
  if (nodeType(node) !== "MemberExpression" || field(node, "computed") === true) return undefined;
  return identifierName(field(node, "property"));
}

/**
 * @param {unknown} node
 * @returns {boolean}
 */
export function isFunction(node) {
  const type = nodeType(node);
  return (
    type === "FunctionDeclaration" ||
    type === "FunctionExpression" ||
    type === "ArrowFunctionExpression"
  );
}
