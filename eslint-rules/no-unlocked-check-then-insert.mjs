// @ts-check
import { field, identifierName, isFunction, memberPropertyName, nodeType } from "./ast-fields.mjs";
import { isTransactionClient } from "./transaction-clients.mjs";

/*
 * clinica/no-unlocked-check-then-insert (CODING_STANDARDS §4.2).
 *
 * Reports `tx.insert(t)` after a read of `t` on the same transaction (`const t = tx` aliases are
 * followed) unless, before the read, a lock was taken on that same transaction on every path that
 * reaches the read, or an optimistic `version` bump on that transaction runs between them, or the
 * insert ends in ON CONFLICT. A lock in an `if`/ternary branch, on the right of `&&`/`||`/`??`, in a
 * `case`, `catch` or `finally` does not count unless the read sits in the same branch; one in a loop
 * body does.
 *
 * Known limits (the rule is syntactic and does not follow calls):
 * - only a read and an insert in the same function are paired: a read in a helper is not seen;
 * - only `insert` is a write: a check-then-update is not reported (most updates are atomic through
 *   their own WHERE, so reporting them would be mostly false positives);
 * - a `lock*` helper is trusted by name (it must receive the transaction first), not checked to lock;
 * - a `version` bump counts on any table, and whether its row count is checked is not seen;
 * - locking SQL counts only when run in place, as `tx.execute(sql`…`)`.
 */

/**
 * @typedef {import("estree").Node & { parent?: Node }} Node
 * @typedef {import("eslint").Scope.Variable} Variable
 * @typedef {{ fn: Node | null, pos: number }} Marker
 * @typedef {Marker & { table: string, variable: Variable, node: Node }} Access
 * @typedef {Access} Write
 * @typedef {Marker & { node: Node, client: Node | null }} Lock a lock taken at `node` on the
 *   transaction named by `client` (`null`: a lock-proof parameter, held for the whole function)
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
 * The identifier a builder chain starts from: `tx` in `tx.select().from(t).for("update")`.
 *
 * @param {unknown} node
 * @returns {Node | undefined}
 */
function chainRoot(node) {
  let current = node;
  for (;;) {
    const type = nodeType(current);
    if (type === "Identifier") return /** @type {Node} */ (current);
    if (type === "MemberExpression") current = field(current, "object");
    else if (type === "CallExpression") current = field(current, "callee");
    else if (type === "AwaitExpression") current = field(current, "argument");
    else return undefined;
  }
}

/**
 * Whether `child` sits in a branch of `parent` that may not run when `parent` does: an `if`/ternary
 * branch, the right side of `&&`/`||`/`??`, a `switch` case, a `catch` or `finally`. Loop bodies
 * are not counted: a lock per element of the list that is then read is the usual shape.
 *
 * @param {Node} parent
 * @param {Node} child
 * @returns {boolean}
 */
function isConditionalBranch(parent, child) {
  switch (parent.type) {
    case "IfStatement":
    case "ConditionalExpression":
      return child !== parent.test;
    case "LogicalExpression":
      return child === parent.right;
    case "SwitchCase":
    case "CatchClause":
      return true;
    case "TryStatement":
      return child === parent.finalizer;
    default:
      return false;
  }
}

/**
 * Whether `outer`'s source range holds `inner`'s start.
 *
 * @param {Node} outer
 * @param {Node} inner
 * @returns {boolean}
 */
function contains(outer, inner) {
  const range = field(outer, "range");
  const end = Array.isArray(range) && typeof range[1] === "number" ? range[1] : -1;
  const at = startOf(inner);
  return startOf(outer) <= at && at < end;
}

/**
 * Whether the lock at `lock` runs on every path that reaches `read`: walking out from the lock to
 * the first node that also holds the read, it never leaves a conditional branch (see
 * {@link isConditionalBranch}). `if (flag) { lock; read; }` passes; `if (flag) lock; read;` does not.
 *
 * @param {Node} lock
 * @param {Node} read
 * @returns {boolean}
 */
function dominates(lock, read) {
  /** @type {Node} */
  let child = lock;
  for (let current = lock.parent; current; child = current, current = current.parent) {
    if (isConditionalBranch(current, child)) return false;
    if (contains(current, read)) return true;
  }
  return false;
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
        '`{{table}}` is read and then inserted on the transaction `{{name}}` with no lock taken before the read, so two concurrent calls can both see no row (a 23505, or a duplicate). Take a lock before the read (a helper from src/db/row-locks.ts, `.for("no key update")` on a parent row, an advisory lock), bump an optimistic `version` before the insert, or let the insert resolve it with `.onConflictDoNothing()` / `.onConflictDoUpdate()`.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    /** @type {Lock[]} */
    const locks = [];

    /**
     * @param {Node} node
     * @param {unknown} at
     * @param {Node | undefined} client the identifier of the transaction the lock is taken on
     */
    function recordLock(node, at, client) {
      if (client) locks.push({ fn: enclosingFunction(node), pos: startOf(at), node, client });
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
      if (holdsProof) locks.push({ fn, pos: startOf(fn), node: fn, client: null });
    }

    return {
      FunctionDeclaration: recordLockProofParameter,
      FunctionExpression: recordLockProofParameter,
      ArrowFunctionExpression: recordLockProofParameter,
      CallExpression(node) {
        const callee = node.callee;
        if (memberPropertyName(callee) === "for") {
          // A row lock on the chain's own transaction: `tx.select().from(parent)….for(…)`.
          recordLock(node, field(callee, "property"), chainRoot(callee));
          return;
        }
        const name = identifierName(callee) ?? memberPropertyName(callee);
        if (name !== undefined && LOCK_HELPER.test(name)) {
          // `lockEncounter(tx, id)`: the helper locks on the transaction it receives first.
          const client = firstArgument(node);
          if (nodeType(client) === "Identifier")
            recordLock(node, callee, /** @type {Node} */ (client));
        }
      },
      TaggedTemplateExpression(node) {
        if (identifierName(node.tag) !== "sql") return;
        const text = node.quasi.quasis.map((quasi) => quasi.value.raw).join(" ");
        if (!LOCKING_SQL.test(text)) return;
        // Counted only when run in place: `tx.execute(sql`SELECT pg_advisory_xact_lock(…)`)`.
        const call = node.parent;
        if (
          call?.type === "CallExpression" &&
          memberPropertyName(call.callee) === "execute" &&
          firstArgument(call) === node
        ) {
          recordLock(node, node, chainRoot(field(call.callee, "object")));
        }
      },
      "Program:exit"() {
        /** The variable each identifier resolves to. @type {Map<unknown, Variable>} */
        const resolved = new Map();
        for (const scope of sourceCode.scopeManager?.scopes ?? []) {
          for (const reference of scope.references) {
            if (reference.resolved) resolved.set(reference.identifier, reference.resolved);
          }
        }

        /**
         * The transaction a variable stands for, following `const t = tx` aliases.
         *
         * @param {Variable} variable
         * @returns {Variable}
         */
        function rootOf(variable) {
          /** @type {Variable} */
          let current = variable;
          for (let depth = 0; depth < 8; depth += 1) {
            const def = current.defs.length === 1 ? current.defs[0] : undefined;
            const init =
              def?.type === "Variable" && field(def.parent, "kind") === "const"
                ? field(def.node, "init")
                : undefined;
            const next = nodeType(init) === "Identifier" ? resolved.get(init) : undefined;
            if (!next) return current;
            current = next;
          }
          return current;
        }

        /**
         * Whether `variable` holds a transaction client, directly or as a `const` alias of one.
         *
         * @param {Variable} variable
         * @returns {boolean}
         */
        function isClient(variable) {
          return isTransactionClient(variable) || isTransactionClient(rootOf(variable));
        }

        /** @type {Access[]} */
        const reads = [];
        /** @type {Write[]} */
        const writes = [];
        /**
         * Optimistic version checks (`update(t).set({ version: … }).where(version = read)`): the
         * second of two racing calls updates no row, so one taken before the insert also serializes.
         * @type {Lock[]}
         */
        const versionChecks = [];

        for (const scope of sourceCode.scopeManager?.scopes ?? []) {
          for (const variable of scope.variables) {
            if (!isClient(variable)) continue;
            const client = rootOf(variable);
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
                  if (table) reads.push({ fn, pos, table, variable: client, node: id });
                  break;
                }
              } else if (method === "$count") {
                const call = member.parent;
                const table = call ? tableName(firstArgument(call)) : undefined;
                if (table) reads.push({ fn, pos, table, variable: client, node: id });
              } else if (method === "query") {
                const table = memberPropertyName(member.parent);
                if (table) reads.push({ fn, pos, table, variable: client, node: id });
              } else if (method === "update") {
                if (
                  [...chainCalls(member)].some(
                    ([name, call]) => name === "set" && setsVersion(call),
                  )
                ) {
                  versionChecks.push({ fn, pos, node: id, client: id });
                }
              } else if (method === "insert") {
                const calls = [...chainCalls(member)];
                const first = calls[0];
                const table = first ? tableName(firstArgument(first[1])) : undefined;
                if (!first || !table || calls.some(([name]) => CONFLICT_CLAUSES.has(name)))
                  continue;
                writes.push({ fn, pos, table, variable: client, node: first[1] });
              }
            }
          }
        }

        for (const write of writes) {
          const firstRead = reads
            .filter(
              (read) =>
                read.fn === write.fn &&
                read.variable === write.variable &&
                read.table === write.table &&
                read.pos < write.pos,
            )
            .sort((a, b) => a.pos - b.pos)[0];
          if (!firstRead) continue;
          /**
           * Whether `lock` is taken on the write's transaction (or is a lock-proof parameter).
           *
           * @param {Lock} lock
           * @returns {boolean}
           */
          const onSameTransaction = (lock) => {
            if (lock.client === null) return true;
            const variable = resolved.get(lock.client);
            return variable !== undefined && rootOf(variable) === write.variable;
          };
          const locked =
            locks.some(
              (lock) =>
                lock.fn === write.fn &&
                lock.pos < firstRead.pos &&
                onSameTransaction(lock) &&
                (lock.client === null || dominates(lock.node, firstRead.node)),
            ) ||
            versionChecks.some(
              (check) =>
                check.fn === write.fn &&
                check.pos < write.pos &&
                onSameTransaction(check) &&
                dominates(check.node, firstRead.node),
            );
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
