// @ts-check
import { field, identifierName, memberPropertyName, nodeType } from "./ast-fields.mjs";
import { isTransactionClient } from "./transaction-clients.mjs";

/**
 * @typedef {import("estree").Node & { parent?: Node }} Node
 * @typedef {import("eslint").Scope.Variable} Variable
 */

/** `Promise` combinators that run their inputs at the same time. */
const CONCURRENT_COMBINATORS = new Set(["all", "allSettled", "any", "race"]);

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
              for (
                let parent = current.parent;
                parent && current !== variable.scope.block;
                parent = current.parent
              ) {
                if (
                  parent.type === "ArrayExpression" &&
                  isConcurrentCombinatorCall(parent.parent) &&
                  parent.parent
                ) {
                  const slot =
                    current.type === "SpreadElement" ? "fan-out" : parent.elements.indexOf(current);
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
