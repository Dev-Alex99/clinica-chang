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

/**
 * `res.json()`: its result is `any`, so giving it a type annotation is as unchecked as `as`.
 * (`fetch(...)` resolves to a typed `Response`, so annotating that is fine.)
 *
 * @param {Node} node
 * @returns {boolean}
 */
function isJsonBodyCall(node) {
  return (
    node.type === "CallExpression" &&
    memberPropertyName(field(node, "callee")) === "json" &&
    node.arguments.length === 0
  );
}

/**
 * Whether a `: T` annotation (the `TSTypeAnnotation` wrapper, or `undefined` when there is none)
 * claims a shape. `unknown` and `Promise<unknown>` do not.
 *
 * @param {unknown} annotation
 * @returns {boolean}
 */
function annotationClaimsShape(annotation) {
  const type = field(annotation, "typeAnnotation");
  if (type === undefined || nodeType(type) === "TSUnknownKeyword") return false;
  if (nodeType(type) === "TSTypeReference" && identifierName(field(type, "typeName")) === "Promise") {
    const typeArguments = field(type, "typeArguments") ?? field(type, "typeParameters");
    const params = field(typeArguments, "params");
    return !(Array.isArray(params) && params.length === 1 && nodeType(params[0]) === "TSUnknownKeyword");
  }
  return true;
}

/**
 * @param {unknown} node
 * @returns {boolean}
 */
function isFunction(node) {
  const type = nodeType(node);
  return type === "FunctionDeclaration" || type === "FunctionExpression" || type === "ArrowFunctionExpression";
}

/**
 * @param {Node} node
 * @returns {Node | undefined}
 */
function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (isFunction(current)) return current;
  }
  return undefined;
}

/**
 * The callback passed to `promise.then(callback)`, when `call` is such a call.
 *
 * @param {Node | undefined} call
 * @returns {Node | undefined}
 */
function thenCallback(call) {
  if (call?.type !== "CallExpression" || memberPropertyName(field(call, "callee")) !== "then") return undefined;
  const [callback] = call.arguments;
  return isFunction(callback) ? callback : undefined;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noApiJsonCast = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid unchecked types on API responses (`as` on `res.json()`/`fetch`, or a typed variable, parameter or return receiving `res.json()`); validate them with Zod or a type guard.",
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
      apiAnnotation:
        "`res.json()` returns `any`, so this type annotation is an unchecked cast. Type it as `unknown` and validate it with a Zod schema (or a type guard).",
      legacyGrew:
        "This file has {{count}} unchecked types on API responses but its legacy allowance is {{allowed}}. Validate the response with Zod instead of adding casts.",
      legacyShrank:
        "This file now has {{count}} unchecked types on API responses (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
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
    /**
     * Every unchecked claim about a response's shape, with how it was made.
     * @type {Map<Node, "apiCast" | "apiAnnotation">}
     */
    const findings = new Map();
    /**
     * Variables holding response data; `true` when the value is still the `any` from `res.json()`.
     * @type {Map<Variable, boolean>}
     */
    const taintedVariables = new Map();
    /** @type {Array<[Variable, boolean]>} */
    const pending = [];

    /**
     * @param {Variable} variable
     * @param {boolean} untyped
     */
    function taint(variable, untyped) {
      const known = taintedVariables.get(variable);
      if (known === true || known === untyped) return;
      taintedVariables.set(variable, untyped);
      pending.push([variable, untyped]);
    }

    /**
     * @param {Node} node
     * @param {"apiCast" | "apiAnnotation"} kind
     */
    function record(node, kind) {
      if (!findings.has(node)) findings.set(node, kind);
    }

    /**
     * The response data is the result of `fn` (returned, or an arrow's expression body).
     *
     * @param {Node} fn
     * @param {Node} at
     * @param {boolean} untyped
     */
    function returnedFrom(fn, at, untyped) {
      if (untyped && annotationClaimsShape(field(fn, "returnType"))) {
        record(at, "apiAnnotation");
        return;
      }
      // A `.then` callback's result becomes the result of the `.then(...)` call.
      const call = fn.parent;
      if (call && thenCallback(call) === fn) follow(call, untyped);
    }

    /**
     * The response data is what `promise.then(callback)` hands to the callback's first parameter.
     *
     * @param {Node} callback
     * @param {boolean} untyped
     */
    function passedToCallback(callback, untyped) {
      const [param] = /** @type {Node[]} */ (field(callback, "params") ?? []);
      if (!param) return;
      if (untyped && annotationClaimsShape(field(param, "typeAnnotation"))) {
        record(param, "apiAnnotation");
        return;
      }
      const [start, end] = param.range ?? [0, -1];
      for (const variable of sourceCode.getDeclaredVariables(callback)) {
        const declaredInParam = variable.defs.some(
          (def) => def.type === "Parameter" && (def.name.range?.[0] ?? -1) >= start && (def.name.range?.[1] ?? Infinity) <= end,
        );
        if (declaredInParam) taint(variable, untyped);
      }
    }

    /**
     * Walks outwards from an expression holding unvalidated response data, recording every shape
     * assertion or type annotation on it and every variable it is stored in.
     *
     * @param {Node} start
     * @param {boolean} startsUntyped whether the expression is still the `any` from `res.json()`
     */
    function follow(start, startsUntyped) {
      let untyped = startsUntyped;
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

        if (isAssertion) {
          if (assertsAShape(parent)) record(parent, "apiCast");
          // After an assertion the value has the asserted type, not `any`.
          untyped = false;
        }
        if (!passesThrough && !isAssertion) break;
        current = parent;
      }

      const holder = current.parent;
      if (holder?.type === "VariableDeclarator" && holder.init === current) {
        const annotation = field(holder.id, "typeAnnotation");
        if (untyped && annotationClaimsShape(annotation)) record(holder.id, "apiAnnotation");
        const stillUntyped = untyped && annotation === undefined;
        sourceCode.getDeclaredVariables(holder).forEach((variable) => taint(variable, stillUntyped));
      } else if (holder?.type === "AssignmentExpression" && holder.right === current) {
        const name = identifierName(holder.left);
        const variable = name ? findVariable(sourceCode.getScope(holder), name) : undefined;
        if (variable) {
          const annotations = variable.defs.map((def) => field(def.name, "typeAnnotation"));
          if (untyped && annotations.some(annotationClaimsShape)) record(holder, "apiAnnotation");
          taint(variable, untyped && annotations.every((annotation) => annotation === undefined));
        }
      } else if (holder?.type === "ReturnStatement") {
        const fn = enclosingFunction(holder);
        if (fn) returnedFrom(fn, holder, untyped);
      } else if (holder && isFunction(holder) && field(holder, "body") === current) {
        returnedFrom(holder, current, untyped);
      } else if (holder && field(holder, "callee") === current) {
        const callback = thenCallback(holder);
        if (callback) passedToCallback(callback, untyped);
      }
    }

    return {
      CallExpression(node) {
        if (isApiResponseCall(node)) responseCalls.push(node);
      },
      "Program:exit"(program) {
        responseCalls.forEach((call) => follow(call, isJsonBodyCall(call)));
        for (let entry = pending.pop(); entry; entry = pending.pop()) {
          const [variable, untyped] = entry;
          for (const reference of variable.references) {
            if (reference.isRead()) follow(reference.identifier, untyped);
          }
        }

        if (findings.size > allowed) {
          for (const [node, kind] of findings) {
            const messageId = allowed > 0 ? "legacyGrew" : kind;
            context.report({ node, messageId, data: { count: findings.size, allowed } });
          }
        } else if (findings.size < allowed) {
          context.report({
            node: program,
            loc: { line: 1, column: 0 },
            messageId: "legacyShrank",
            data: { count: findings.size, allowed },
          });
        }
      },
    };
  },
};
