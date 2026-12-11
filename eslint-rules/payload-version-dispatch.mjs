// @ts-check
import { field, memberPropertyName, nodeType } from "./ast-fields.mjs";

const EQUALITY = new Set(["===", "!==", "==", "!="]);

/**
 * `x.schemaVersion` or `x?.schemaVersion`.
 *
 * @param {unknown} node
 * @returns {boolean}
 */
function isSchemaVersion(node) {
  const inner = nodeType(node) === "ChainExpression" ? field(node, "expression") : node;
  return memberPropertyName(inner) === "schemaVersion";
}

/**
 * @param {unknown} node
 * @returns {boolean}
 */
function isNumberLiteral(node) {
  return nodeType(node) === "Literal" && typeof field(node, "value") === "number";
}

/** @type {import("eslint").Rule.RuleModule} */
export const payloadVersionDispatch = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Specialty payload versions are told apart in src/lib/clinical/versioned-payload.ts only (env/03), so a new version is taught to every reader in one place.",
    },
    schema: [],
    messages: {
      dispatch:
        "Do not dispatch on the payload version here: use isVersionedPayload / versionedPayloadContent from src/lib/clinical/versioned-payload.ts, and add what the new version needs there.",
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (node.operator === "in") {
          if (nodeType(node.left) === "Literal" && field(node.left, "value") === "values") {
            context.report({ node, messageId: "dispatch" });
          }
          return;
        }
        if (!EQUALITY.has(node.operator)) return;
        if (
          (isSchemaVersion(node.left) && isNumberLiteral(node.right)) ||
          (isSchemaVersion(node.right) && isNumberLiteral(node.left))
        ) {
          context.report({ node, messageId: "dispatch" });
        }
      },
    };
  },
};
