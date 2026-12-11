// @ts-check
import { field, identifierName, isFunction, memberPropertyName, nodeType } from "./ast-fields.mjs";
import { isTransactionClient } from "./transaction-clients.mjs";

/**
 * @typedef {import("estree").Node & { parent?: Node }} Node
 * @typedef {import("eslint").Scope.Variable} Variable
 * @typedef {{ fn: Node | null, pos: number }} Marker
 * @typedef {Marker & { table: string, variable: Variable }} Access
 * @typedef {Access & { node: Node }} Write
 */

/**
 * Whether a `.set({...})` call bumps an optimistic `version` column.
 *
 * @param {Node} call
 * @returns {boolean}
 */
function setsVersion(call) {
  const values = firstArgument(call);
  const properties = field(values, "properties");
  return (
    nodeType(values) === "ObjectExpression" &&
    Array.isArray(properties) &&
    properties.some((property) => identifierName(field(property, "key")) === "version")
  );
}

/** Builder methods that end a write's conflict handling in the database (no check needed). */
const CONFLICT_CLAUSES = new Set(["onConflictDoNothing", "onConflictDoUpdate"]);

/** Helpers that take a lock by name: `lockEncounter`, `lockPatient`, `lockIssuanceRequest`… */
const LOCK_HELPER = /^lock[A-Z]/;

/** Raw SQL that takes a lock: an advisory lock or a row lock. */
const LOCKING_SQL = /pg_advisory_xact_lock|\bfor\s+(?:no\s+key\s+)?update\b|\bfor\s+share\b/i;

/**
 * @param {unknown} node
 * @returns {number}
 */
function startOf(node) {
  const range = field(node, "range");
  return Array.isArray(range) && typeof range[0] === "number" ? range[0] : -1;
}

/**
 * The function whose body holds `node` (`null` at module level).
 *
 * @param {Node} node
 * @returns {Node | null}
 */
function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (isFunction(current)) return current;
  }
  return null;
}

/**
 * The table a builder call names: `users` in `insert(users)`, `schema.users` → `users`.
 *
 * @param {unknown} node
 * @returns {string | undefined}
 */
function tableName(node) {
  return identifierName(node) ?? memberPropertyName(node);
}

/**
 * Walks a builder chain upwards from `start` (`tx.select()` → `.from(t)` → `.where()`…) and yields
 * each method call as `[name, call]`.
 *
 * @param {Node} start the member expression `tx.<method>`
 * @returns {Generator<[string, Node]>}
 */
function* chainCalls(start) {
  /** @type {Node} */
  let member = start;
  for (;;) {
    const call = member.parent;
    if (!call || call.type !== "CallExpression" || call.callee !== member) return;
    yield [memberPropertyName(member) ?? "", call];
    const next = call.parent;
    if (!next || next.type !== "MemberExpression" || next.object !== call) return;
    member = next;
  }
}

/**
 * The first argument of a call.
 *
 * @param {Node} call
 * @returns {unknown}
 */
function firstArgument(call) {
  const args = field(call, "arguments");
  return Array.isArray(args) ? args[0] : undefined;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noUnlockedCheckThenInsert = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid reading a table and then inserting into it on the same transaction without a lock or ON CONFLICT: two concurrent calls both see no row and the second fails with 23505.",
    },
    schema: [],
    messages: {
      unlocked:
        "`{{table}}` is read and then inserted on the transaction `{{name}}` with no lock taken before the read, so two concurrent calls can both see no row (a 23505, or a duplicate). Take a lock before the read (a helper from src/db/row-locks.ts, `.for(\"no key update\")` on a parent row, an advisory lock), bump an optimistic `version` before the insert, or let the insert resolve it with `.onConflictDoNothing()` / `.onConflictDoUpdate()`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    /** @type {Marker[]} */
    const locks = [];

    /**
     * @param {Node} node
     * @param {unknown} at
     */
    function recordLock(node, at) {
      locks.push({ fn: enclosingFunction(node), pos: startOf(at) });
    }

    /** @param {Node} fn */
    function recordLockProofParameter(fn) {
      const params = field(fn, "params");
      if (!Array.isArray(params)) return;
      const holdsProof = params.some((param) => {
        const type = field(field(param, "typeAnnotation"), "typeAnnotation");
        return /^Locked[A-Z]/.test(identifierName(field(type, "typeName")) ?? "");
      });
      // A `LockedEncounter` parameter is proof that the caller holds the lock (src/db/row-locks.ts).
      if (holdsProof) locks.push({ fn, pos: startOf(fn) });
    }

    return {
      FunctionDeclaration: recordLockProofParameter,
      FunctionExpression: recordLockProofParameter,
      ArrowFunctionExpression: recordLockProofParameter,
      CallExpression(node) {
        const callee = node.callee;
        if (memberPropertyName(callee) === "for") {
          recordLock(node, field(callee, "property"));
          return;
        }
        const name = identifierName(callee) ?? memberPropertyName(callee);
        if (name !== undefined && LOCK_HELPER.test(name)) recordLock(node, callee);
      },
      TaggedTemplateExpression(node) {
        if (identifierName(node.tag) !== "sql") return;
        const text = node.quasi.quasis.map((quasi) => quasi.value.raw).join(" ");
        if (LOCKING_SQL.test(text)) recordLock(node, node);
      },
      "Program:exit"() {
        /** @type {Access[]} */
        const reads = [];
        /** @type {Write[]} */
        const writes = [];
        /**
         * Optimistic version checks (`update(t).set({ version: … }).where(version = read)`): the
         * second of two racing calls updates no row, so one taken before the insert also serializes.
         * @type {Marker[]}
         */
        const versionChecks = [];

        for (const scope of sourceCode.scopeManager?.scopes ?? []) {
          for (const variable of scope.variables) {
            if (!isTransactionClient(variable)) continue;
            for (const reference of variable.references) {
              const id = /** @type {Node} */ (reference.identifier);
              const member = id.parent;
              if (!member || member.type !== "MemberExpression" || member.object !== id) continue;
              const fn = enclosingFunction(id);
              const pos = startOf(id);
              const method = memberPropertyName(member);

              if (method === "select" || method === "selectDistinct") {
                for (const [name, call] of chainCalls(member)) {
                  if (name !== "from") continue;
                  const table = tableName(firstArgument(call));
                  if (table) reads.push({ fn, pos, table, variable });
                  break;
                }
              } else if (method === "$count") {
                const call = member.parent;
                const table = call ? tableName(firstArgument(call)) : undefined;
                if (table) reads.push({ fn, pos, table, variable });
              } else if (method === "query") {
                const table = memberPropertyName(member.parent);
                if (table) reads.push({ fn, pos, table, variable });
              } else if (method === "update") {
                if ([...chainCalls(member)].some(([name, call]) => name === "set" && setsVersion(call))) {
                  versionChecks.push({ fn, pos });
                }
              } else if (method === "insert") {
                const calls = [...chainCalls(member)];
                const first = calls[0];
                const table = first ? tableName(firstArgument(first[1])) : undefined;
                if (!first || !table || calls.some(([name]) => CONFLICT_CLAUSES.has(name))) continue;
                writes.push({ fn, pos, table, variable, node: first[1] });
              }
            }
          }
        }

        for (const write of writes) {
          const firstRead = reads
            .filter(
              (read) =>
                read.fn === write.fn && read.variable === write.variable && read.table === write.table && read.pos < write.pos,
            )
            .sort((a, b) => a.pos - b.pos)[0];
          if (!firstRead) continue;
          const locked =
            locks.some((lock) => lock.fn === write.fn && lock.pos < firstRead.pos) ||
            versionChecks.some((check) => check.fn === write.fn && check.pos < write.pos);
          if (!locked) {
            context.report({
              node: write.node,
              messageId: "unlocked",
              data: { table: write.table, name: write.variable.name },
            });
          }
        }
      },
    };
  },
};
