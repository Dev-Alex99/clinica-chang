/**
 * Named database objects that a migration's SQL creates, replaces, alters or drops, for the kinds
 * Drizzle snapshots do not track (functions, procedures, triggers, policies, views, rules) plus
 * indexes. Two branches that both touch one of them cannot be ordered blindly: the later
 * migration would silently override, or fail against, the other's definition.
 */

/** Replaces comments, string literals and dollar-quoted bodies with spaces, keeping identifiers. */
function codeOnly(sql: string): string {
  let result = "";
  let index = 0;
  const skipTo = (end: number): void => {
    result += " ".repeat(end - index);
    index = end;
  };
  while (index < sql.length) {
    const rest = sql.slice(index);
    if (rest.startsWith("--")) {
      const newline = sql.indexOf("\n", index);
      skipTo(newline === -1 ? sql.length : newline);
    } else if (rest.startsWith("/*")) {
      const close = sql.indexOf("*/", index + 2);
      skipTo(close === -1 ? sql.length : close + 2);
    } else if (rest.startsWith("'")) {
      const literal = /^'(?:[^']|'')*'?/.exec(rest);
      skipTo(index + (literal?.[0].length ?? 1));
    } else if (rest.startsWith('"')) {
      const identifier = /^"(?:[^"]|"")*"?/.exec(rest)?.[0] ?? '"';
      result += identifier;
      index += identifier.length;
    } else {
      const dollarTag = /^\$[A-Za-z_]*\$/.exec(rest)?.[0];
      if (dollarTag === undefined) {
        result += sql[index];
        index += 1;
      } else {
        const close = sql.indexOf(dollarTag, index + dollarTag.length);
        skipTo(close === -1 ? sql.length : close + dollarTag.length);
      }
    }
  }
  return result;
}

const IDENTIFIER = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
const IDENTIFIERS = new RegExp(IDENTIFIER, "g");
const QUALIFIED_NAME = String.raw`${IDENTIFIER}(?:\s*\.\s*${IDENTIFIER})?`;

const DEFINITION = new RegExp(
  String.raw`\b(?:CREATE(?:\s+OR\s+REPLACE)?|DROP|ALTER)\s+(?:(?:UNIQUE|MATERIALIZED|CONSTRAINT)\s+)?` +
    String.raw`(FUNCTION|PROCEDURE|TRIGGER|POLICY|VIEW|INDEX|RULE)\s+(?:CONCURRENTLY\s+)?` +
    String.raw`(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(${QUALIFIED_NAME})`,
  "gi",
);

const TARGET_TABLE = new RegExp(String.raw`^[^;]*?\bON\s+(${QUALIFIED_NAME})`, "i");

/** Kinds named per table: two tables may each have a trigger or policy of the same name. */
const TABLE_SCOPED = new Set(["trigger", "policy", "rule"]);

function normalizeName(name: string): string {
  const parts = (name.match(IDENTIFIERS) ?? []).map((part) =>
    part.startsWith('"') ? part.slice(1, -1).replaceAll('""', '"') : part.toLowerCase(),
  );
  return parts.length === 2 && parts[0] === "public" ? (parts[1] ?? "") : parts.join(".");
}

/** Objects the SQL defines, as `kind name` (`kind name on table` for table-scoped kinds). */
export function sqlObjects(sql: string): Set<string> {
  const code = codeOnly(sql);
  const objects = new Set<string>();
  for (const match of code.matchAll(DEFINITION)) {
    const [statement, rawKind, rawName] = match;
    if (rawKind === undefined || rawName === undefined || rawName.toLowerCase() === "on") {
      continue;
    }
    const kind = rawKind.toLowerCase();
    const name = normalizeName(rawName);
    if (!TABLE_SCOPED.has(kind)) {
      objects.add(`${kind} ${name}`);
      continue;
    }
    const table = TARGET_TABLE.exec(code.slice(match.index + statement.length))?.[1];
    objects.add(
      table === undefined ? `${kind} ${name}` : `${kind} ${name} on ${normalizeName(table)}`,
    );
  }
  return objects;
}
