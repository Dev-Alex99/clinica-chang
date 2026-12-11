// @ts-check
import { field, identifierName, isFunction, memberPropertyName, nodeType } from "./ast-fields.mjs";

/** Type aliases (src/lib/audit/audit-service.ts, src/db/tenant-scope.ts) whose values may be a transaction client. */
const TRANSACTION_TYPES = new Set(["DbOrTx", "AppTransaction", "TenantTx", "PlatformTx"]);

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
  return (
    nodeType(type) === "TSTypeReference" &&
    TRANSACTION_TYPES.has(identifierName(field(type, "typeName")) ?? "")
  );
}

/** Methods whose callback receives a transaction client: `db.transaction` and `TenantScope.run`. */
const TRANSACTION_OPENERS = new Set(["transaction", "run"]);

/**
 * `tx` in `db.transaction(async (tx) => ...)` or `scope.run(async (tx) => ...)`.
 *
 * @param {import("eslint").Scope.Definition} def
 * @returns {boolean}
 */
function isTransactionCallbackClient(def) {
  const fn = def.node;
  const call = fn.parent;
  if (!isFunction(fn) || nodeType(call) !== "CallExpression") return false;
  if (!TRANSACTION_OPENERS.has(memberPropertyName(field(call, "callee")) ?? "")) return false;
  const args = field(call, "arguments");
  const params = field(fn, "params");
  return Array.isArray(args) && args[0] === fn && Array.isArray(params) && params[0] === def.name;
}

/**
 * A variable that holds a transaction client: the callback parameter of `db.transaction(...)` or
 * `scope.run(...)`, or a variable or parameter typed `DbOrTx`, `AppTransaction`, `TenantTx` or `PlatformTx`.
 *
 * @param {import("eslint").Scope.Variable} variable
 * @returns {boolean}
 */
export function isTransactionClient(variable) {
  return variable.defs.some((def) => {
    if (def.type !== "Parameter" && def.type !== "Variable") return false;
    if (def.type === "Parameter" && isTransactionCallbackClient(def)) return true;
    return namesTransactionType(field(field(def.name, "typeAnnotation"), "typeAnnotation"));
  });
}
