// @ts-check
import { field, identifierName, isFunction, memberPropertyName, nodeType } from "./ast-fields.mjs";

/**
 * @typedef {import("estree").Node & { parent?: Node }} Node
 * @typedef {import("eslint").Scope.Variable} Variable
 */

/** Type aliases (src/lib/audit/audit-service.ts, src/db/tenant-scope.ts) whose values may be a transaction client. */
const TRANSACTION_TYPES = new Set(["DbOrTx", "AppTransaction", "TenantTx", "PlatformTx"]);

/** `Promise` combinators that run their inputs at the same time. */
const CONCURRENT_COMBINATORS = new Set(["all", "allSettled", "any", "race"]);

/**
 * Whether a type annotation (or one member of a union) names a transaction client type.
 *
 * @param {unknown} type
 * @returns {boolean}
 */
function namesTransactionType(type) {
  if (nodeType(type) === "TSUnionType") {
    const members = field(type, "types");
    return Array.isArray(members) && members.some(namesTransactionType);
  }
  return nodeType(type) === "TSTypeReference" && TRANSACTION_TYPES.has(identifierName(field(type, "typeName")) ?? "");
}

/**
 * `tx` in `db.transaction(async (tx) => ...)`.
 *
 * @param {import("eslint").Scope.Definition} def
 * @returns {boolean}
 */
function isTransactionCallbackClient(def) {
  const fn = def.node;
  const call = fn.parent;
  if (!isFunction(fn) || nodeType(call) !== "CallExpression") return false;
  if (memberPropertyName(field(call, "callee")) !== "transaction") return false;
  const args = field(call, "arguments");
  const params = field(fn, "params");
  return Array.isArray(args) && args[0] === fn && Array.isArray(params) && params[0] === def.name;
}

/**
 * @param {Variable} variable
 * @returns {boolean}
 */
function isTransactionClient(variable) {
  return variable.defs.some((def) => {
    if (def.type !== "Parameter" && def.type !== "Variable") return false;
    if (def.type === "Parameter" && isTransactionCallbackClient(def)) return true;
    return namesTransactionType(field(field(def.name, "typeAnnotation"), "typeAnnotation"));
  });
}

/**
 * `Promise.all(...)` and the other concurrent combinators.
 *
 * @param {unknown} node
 * @returns {boolean}
 */
function isConcurrentCombinatorCall(node) {
  const callee = field(node, "callee");
  return (
    nodeType(node) === "CallExpression" &&
    identifierName(field(callee, "object")) === "Promise" &&
    CONCURRENT_COMBINATORS.has(memberPropertyName(callee) ?? "")
  );
}

/** @type {import("eslint").Rule.RuleModule} */
export const noConcurrentTransactionQueries = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid running several queries at once on one transaction client (`Promise.all` over `tx`); pg queues them on the single connection and the overlap hides ordering errors.",
    },
    schema: [],
    messages: {
      concurrent:
        "Several queries run at once on the transaction client `{{name}}`. Await them one after another (or merge them into one query).",
    },
  },
  create(context) {
    const { sourceCode } = context;

    return {
      "Program:exit"() {
        /**
         * For each concurrent call, which of its inputs use each transaction client: the index of an
         * array element, or "fan-out" when one input (a `.map(...)`, a spread) runs many queries.
         * @type {Map<Node, Map<Variable, Set<number | "fan-out">>>}
         */
        const usesByCall = new Map();

        /**
         * @param {Node} call
         * @param {Variable} variable
         * @param {number | "fan-out"} slot
         */
        function recordUse(call, variable, slot) {
          const uses = usesByCall.get(call) ?? new Map();
          const slots = uses.get(variable) ?? new Set();
          slots.add(slot);
          uses.set(variable, slots);
          usesByCall.set(call, uses);
        }

        for (const scope of sourceCode.scopeManager?.scopes ?? []) {
          for (const variable of scope.variables) {
            if (!isTransactionClient(variable)) continue;
            for (const reference of variable.references) {
              // Walk outwards, without leaving the scope that declares the client.
              /** @type {Node} */
              let current = /** @type {Node} */ (reference.identifier);
              for (let parent = current.parent; parent && current !== variable.scope.block; parent = current.parent) {
                if (parent.type === "ArrayExpression" && isConcurrentCombinatorCall(parent.parent) && parent.parent) {
                  const slot = current.type === "SpreadElement" ? "fan-out" : parent.elements.indexOf(current);
                  recordUse(parent.parent, variable, slot);
                  break;
                }
                if (isConcurrentCombinatorCall(parent) && field(parent, "callee") !== current) {
                  recordUse(parent, variable, "fan-out");
                  break;
                }
                current = parent;
              }
            }
          }
        }

        for (const [call, uses] of usesByCall) {
          const shared = [...uses].find(([, slots]) => slots.has("fan-out") || slots.size > 1);
          if (shared) {
            context.report({ node: call, messageId: "concurrent", data: { name: shared[0].name } });
          }
        }
      },
    };
  },
};
