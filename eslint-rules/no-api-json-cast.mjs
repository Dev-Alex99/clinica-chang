// @ts-check
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

/**
 * @typedef {import("estree").Node & { parent?: Node }} Node
 * @typedef {import("eslint").Scope.Variable} Variable
 * @typedef {import("eslint").Scope.Scope} Scope
 */

const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/**
 * Reads an AST property without trusting estree's types, which do not cover TypeScript nodes.
 *
 * @param {unknown} node
 * @param {string} key
 * @returns {unknown}
 */
function field(node, key) {
  return typeof node === "object" && node !== null && key in node
    ? /** @type {Record<string, unknown>} */ (node)[key]
    : undefined;
}

/**
 * @param {unknown} node
 * @returns {string | undefined}
 */
function nodeType(node) {
  const type = field(node, "type");
  return typeof type === "string" ? type : undefined;
}

/**
 * @param {unknown} node
 * @returns {string | undefined}
 */
function identifierName(node) {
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
function memberPropertyName(node) {
  if (nodeType(node) !== "MemberExpression" || field(node, "computed") === true) return undefined;
  return identifierName(field(node, "property"));
}

/**
 * `res.json()` or `fetch(...)` / `window.fetch(...)`: a value that came straight off the network.
 *
 * @param {Node} node
 * @returns {boolean}
 */
function isApiResponseCall(node) {
  if (node.type !== "CallExpression") return false;
  const callee = field(node, "callee");
  if (memberPropertyName(callee) === "json") {
    return node.arguments.length === 0;
  }
  if (identifierName(callee) === "fetch") return true;
  return (
    memberPropertyName(callee) === "fetch" &&
    GLOBAL_OBJECTS.has(identifierName(field(callee, "object")) ?? "")
  );
}

/**
 * `as const` and `as unknown` do not claim a shape, so they are allowed.
 *
 * @param {unknown} assertion
 * @returns {boolean}
 */
function assertsAShape(assertion) {
  const annotation = field(assertion, "typeAnnotation");
  if (nodeType(annotation) === "TSUnknownKeyword") return false;
  return !(
    nodeType(annotation) === "TSTypeReference" &&
    identifierName(field(annotation, "typeName")) === "const"
  );
}

/**
 * @param {Scope | null} scope
 * @param {string} name
 * @returns {Variable | undefined}
 */
function findVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return undefined;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noApiJsonCast = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid `as` assertions on API responses (`res.json()`, `fetch`); validate them with Zod or a type guard.",
    },
    schema: [
      {
        type: "object",
        properties: { legacy: legacyAllowanceSchema },
        additionalProperties: false,
      },
    ],
    messages: {
      apiCast:
        "Do not assert the type of an API response with `as`. Validate it with a Zod schema (or a type guard) instead.",
      legacyGrew:
        "This file has {{count}} `as` assertions on API responses but its legacy allowance is {{allowed}}. Validate the response with Zod instead of adding casts.",
      legacyShrank:
        "This file now has {{count}} `as` assertions on API responses (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
    },
  },
  create(context) {
    const [options] = context.options;
    /** @type {Record<string, number>} */
    const legacy = options?.legacy ?? {};
    const allowed = legacy[relativeLintPath(context.cwd, context.filename)] ?? 0;
    const { sourceCode } = context;

    /** @type {Node[]} */
    const responseCalls = [];
    /** @type {Set<Node>} */
    const casts = new Set();
    /** @type {Set<Variable>} */
    const taintedVariables = new Set();
    /** @type {Variable[]} */
    const pending = [];

    /** @param {Variable} variable */
    function taint(variable) {
      if (taintedVariables.has(variable)) return;
      taintedVariables.add(variable);
      pending.push(variable);
    }

    /**
     * Walks outwards from an expression holding unvalidated response data, recording every shape
     * assertion on it and every variable it is stored in.
     *
     * @param {Node} start
     */
    function follow(start) {
      /** @type {Node} */
      let current = start;
      for (let parent = current.parent; parent; parent = current.parent) {
        const type = nodeType(parent);
        const passesThrough =
          (type === "MemberExpression" && field(parent, "object") === current) ||
          (type === "CallExpression" &&
            field(parent, "callee") === current &&
            ["catch", "finally"].includes(memberPropertyName(current) ?? "")) ||
          type === "AwaitExpression" ||
          type === "ChainExpression" ||
          type === "TSNonNullExpression" ||
          type === "TSSatisfiesExpression" ||
          type === "LogicalExpression";
        const isAssertion =
          (type === "TSAsExpression" || type === "TSTypeAssertion") &&
          field(parent, "expression") === current;

        if (isAssertion && assertsAShape(parent)) {
          casts.add(parent);
        }
        if (!passesThrough && !isAssertion) break;
        current = parent;
      }

      const holder = current.parent;
      if (holder?.type === "VariableDeclarator" && holder.init === current) {
        sourceCode.getDeclaredVariables(holder).forEach(taint);
      } else if (holder?.type === "AssignmentExpression" && holder.right === current) {
        const name = identifierName(holder.left);
        const variable = name ? findVariable(sourceCode.getScope(holder), name) : undefined;
        if (variable) taint(variable);
      }
    }

    return {
      CallExpression(node) {
        if (isApiResponseCall(node)) responseCalls.push(node);
      },
      "Program:exit"(program) {
        responseCalls.forEach(follow);
        for (let variable = pending.pop(); variable; variable = pending.pop()) {
          for (const reference of variable.references) {
            if (reference.isRead()) follow(reference.identifier);
          }
        }

        if (casts.size > allowed) {
          const messageId = allowed > 0 ? "legacyGrew" : "apiCast";
          for (const cast of casts) {
            context.report({ node: cast, messageId, data: { count: casts.size, allowed } });
          }
        } else if (casts.size < allowed) {
          context.report({
            node: program,
            loc: { line: 1, column: 0 },
            messageId: "legacyShrank",
            data: { count: casts.size, allowed },
          });
        }
      },
    };
  },
};
