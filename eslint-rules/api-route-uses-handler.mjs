// @ts-check
import { field, identifierName, nodeType } from "./ast-fields.mjs";

/*
 * clinica/api-route-uses-handler (CODING_STANDARDS §4.4).
 *
 * Every HTTP method a `src/app/api/v1/**\/route.ts` exports must be a call of the `apiHandler`
 * imported from `@/lib/http/api-handler` (renamed or not), declared in the route file:
 * `export const GET = apiHandler(…)`, or `export { list as GET }` of a local `const list = apiHandler(…)`.
 * `export *`, destructured exports and re-exports from another module are reported, since the rule
 * cannot see whether what they export is wrapped.
 *
 * Known limit: the rule checks the shape of the export, not the handler's body; a handler that
 * catches its own errors and answers 500 is left to review.
 */

/** The HTTP methods a Next.js route file can export. */
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** The module that defines the one `apiHandler` the rule accepts. */
const API_HANDLER_MODULE = "@/lib/http/api-handler";

/**
 * @typedef {import("eslint").Scope.Scope} Scope
 * @typedef {import("eslint").Scope.Variable} Variable
 */

/**
 * The variable `name` resolves to from `scope`, walking out to the module scope.
 *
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

/**
 * Whether `variable` is `apiHandler` imported from `@/lib/http/api-handler` (renamed or not), not a
 * local function that happens to share the name.
 *
 * @param {Variable | undefined} variable
 * @returns {boolean}
 */
function isImportedApiHandler(variable) {
  return (variable?.defs ?? []).some(
    (def) =>
      def.type === "ImportBinding" &&
      nodeType(def.node) === "ImportSpecifier" &&
      identifierName(field(def.node, "imported")) === "apiHandler" &&
      field(field(def.parent, "source"), "value") === API_HANDLER_MODULE,
  );
}

/**
 * Whether `init` is a call of the imported `apiHandler`.
 *
 * @param {unknown} init
 * @param {Scope} scope
 * @returns {boolean}
 */
function isApiHandlerCall(init, scope) {
  if (nodeType(init) !== "CallExpression") return false;
  const callee = identifierName(field(init, "callee"));
  return callee !== undefined && isImportedApiHandler(findVariable(scope, callee));
}

/**
 * Whether the local binding `name` is `const name = apiHandler(...)`.
 *
 * @param {string} name
 * @param {Scope} scope
 * @returns {boolean}
 */
function isLocalApiHandlerConst(name, scope) {
  const variable = findVariable(scope, name);
  return (variable?.defs ?? []).some(
    (def) =>
      def.type === "Variable" &&
      field(def.parent, "kind") === "const" &&
      nodeType(field(def.node, "id")) === "Identifier" &&
      isApiHandlerCall(field(def.node, "init"), scope),
  );
}

/**
 * Every identifier a binding pattern declares (`{ GET, b: POST }`, `[GET]`, `...rest`).
 *
 * @param {unknown} pattern
 * @returns {unknown[]}
 */
function boundIdentifiers(pattern) {
  switch (nodeType(pattern)) {
    case "Identifier":
      return [pattern];
    case "ObjectPattern": {
      const properties = field(pattern, "properties");
      return Array.isArray(properties)
        ? properties.flatMap((property) =>
            boundIdentifiers(
              nodeType(property) === "RestElement"
                ? field(property, "argument")
                : field(property, "value"),
            ),
          )
        : [];
    }
    case "ArrayPattern": {
      const elements = field(pattern, "elements");
      return Array.isArray(elements) ? elements.flatMap(boundIdentifiers) : [];
    }
    case "RestElement":
      return boundIdentifiers(field(pattern, "argument"));
    case "AssignmentPattern":
      return boundIdentifiers(field(pattern, "left"));
    default:
      return [];
  }
}

/** @type {import("eslint").Rule.RuleModule} */
export const apiRouteUsesHandler = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require every HTTP method exported by an /api/v1 route to be `apiHandler(...)` imported from @/lib/http/api-handler, so no error it throws escapes the shared mapping (409 for a race, never a 500).",
    },
    schema: [],
    messages: {
      wrap: 'Export `{{method}}` as `export const {{method}} = apiHandler("{{method}} /api/v1/…", async (request) => { … })` with `apiHandler` imported from @/lib/http/api-handler, so its errors get the shared mapping.',
      exportAll:
        "Do not `export *` from a route file: the rule cannot see whether the methods it re-exports are wrapped in `apiHandler`. Declare each method here as `export const GET = apiHandler(…)`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      ExportAllDeclaration(node) {
        // `export * as name from` exports one namespace, never a method.
        if (node.exported === null || node.exported === undefined) {
          context.report({ node, messageId: "exportAll" });
        }
      },
      ExportNamedDeclaration(node) {
        const scope = sourceCode.getScope(node);
        const declaration = node.declaration;
        if (
          declaration?.type === "FunctionDeclaration" ||
          declaration?.type === "ClassDeclaration"
        ) {
          const method = identifierName(declaration.id);
          if (method !== undefined && HTTP_METHODS.has(method)) {
            context.report({ node: declaration, messageId: "wrap", data: { method } });
          }
          return;
        }
        if (declaration?.type === "VariableDeclaration") {
          for (const declarator of declaration.declarations) {
            const plain = nodeType(declarator.id) === "Identifier";
            for (const id of boundIdentifiers(declarator.id)) {
              const method = identifierName(id);
              if (method === undefined || !HTTP_METHODS.has(method)) continue;
              // A destructured method comes from somewhere the rule cannot see.
              if (!plain || !isApiHandlerCall(declarator.init, scope)) {
                context.report({ node: declarator, messageId: "wrap", data: { method } });
              }
            }
          }
          return;
        }
        for (const specifier of node.specifiers) {
          const method = identifierName(specifier.exported);
          if (method === undefined || !HTTP_METHODS.has(method)) continue;
          const local = identifierName(specifier.local);
          // `export { x as GET }` passes only when `x` is a local `const x = apiHandler(...)`;
          // a re-export from another module (`export { GET } from "./x"`) cannot be checked.
          const wrapped =
            node.source === null && local !== undefined && isLocalApiHandlerConst(local, scope);
          if (!wrapped) {
            context.report({ node: specifier, messageId: "wrap", data: { method } });
          }
        }
      },
    };
  },
};
