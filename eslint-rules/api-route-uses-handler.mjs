// @ts-check
import { field, identifierName, nodeType } from "./ast-fields.mjs";

/** The HTTP methods a Next.js route file can export. */
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/**
 * Whether `init` is `apiHandler(...)`.
 *
 * @param {unknown} init
 * @returns {boolean}
 */
function isApiHandlerCall(init) {
  return nodeType(init) === "CallExpression" && identifierName(field(init, "callee")) === "apiHandler";
}

/** @type {import("eslint").Rule.RuleModule} */
export const apiRouteUsesHandler = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require every HTTP method exported by an /api/v1 route to be `apiHandler(...)`, so no error it throws escapes the shared mapping (409 for a race, never a 500).",
    },
    schema: [],
    messages: {
      wrap: "Export `{{method}}` as `export const {{method}} = apiHandler(\"{{method}} /api/v1/…\", async (request) => { … })` (src/lib/http/api-handler.ts), so its errors get the shared mapping.",
    },
  },
  create(context) {
    return {
      ExportNamedDeclaration(node) {
        const declaration = node.declaration;
        if (declaration?.type === "FunctionDeclaration") {
          const method = identifierName(declaration.id);
          if (method !== undefined && HTTP_METHODS.has(method)) {
            context.report({ node: declaration, messageId: "wrap", data: { method } });
          }
          return;
        }
        if (declaration?.type === "VariableDeclaration") {
          for (const declarator of declaration.declarations) {
            const method = identifierName(declarator.id);
            if (method !== undefined && HTTP_METHODS.has(method) && !isApiHandlerCall(declarator.init)) {
              context.report({ node: declarator, messageId: "wrap", data: { method } });
            }
          }
          return;
        }
        for (const specifier of node.specifiers) {
          const method = identifierName(specifier.exported);
          if (method !== undefined && HTTP_METHODS.has(method)) {
            context.report({ node: specifier, messageId: "wrap", data: { method } });
          }
        }
      },
    };
  },
};
