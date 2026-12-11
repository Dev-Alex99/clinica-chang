// @ts-check
import path from "node:path";
import { legacyAllowanceSchema, relativeLintPath } from "./ratchet-paths.mjs";

/**
 * Exports of `src/db/index.ts` that hand out a handle without a TenantScope: the platform handle,
 * and the function that brands any drizzle handle as one (spec 02, ticket 13).
 */
const RAW_HANDLES = new Set(["getPlatformDb", "asPlatformDb"]);

/** Tests and their helpers may use the platform handle: they build fixtures and probe RLS itself. */
const TEST_FILE = /(^|\/)(__tests__\/|test\/)|\.test\.tsx?$/;

const ALIASES = new Set(["@/db", "@/db/index"]);

/**
 * Whether an import source names the database module (`src/db/index.ts`), by alias or relatively.
 *
 * @param {unknown} source
 * @param {string} filename
 * @param {string} cwd
 * @returns {boolean}
 */
function isDatabaseModule(source, filename, cwd) {
  if (typeof source !== "string") return false;
  if (ALIASES.has(source)) return true;
  if (!source.startsWith(".")) return false;
  const target = path.resolve(path.dirname(filename), source).replace(/\.(ts|tsx|js|mjs)$/, "");
  const databaseDir = path.join(cwd, "src", "db");
  return target === databaseDir || target === path.join(databaseDir, "index");
}

/**
 * @param {unknown} node
 * @returns {string | undefined}
 */
function exportedName(node) {
  if (typeof node !== "object" || node === null) return undefined;
  if ("name" in node && typeof node.name === "string") return node.name;
  if ("value" in node && typeof node.value === "string") return node.value;
  return undefined;
}

/** @type {import("eslint").Rule.RuleModule} */
export const noRawDbImport = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Clinic data goes through a TenantScope; only the platform modules on the exception list (identity, health, locators, seed) and tests import the platform handle.",
    },
    schema: [
      {
        type: "object",
        properties: { legacy: legacyAllowanceSchema },
        additionalProperties: false,
      },
    ],
    messages: {
      rawImport:
        "Do not import the platform database handle from `@/db`: open a TenantScope (`createTenantScope` in `@/db/tenant-scope`) so RLS confines the query to one clinic.",
      legacyGrew:
        "This file has {{count}} platform database handle imports but its allowance is {{allowed}}. Use a TenantScope instead of adding imports.",
      legacyShrank:
        "This file now has {{count}} platform database handle imports (allowance {{allowed}}). Run `pnpm lint:ratchets` to record the lower count.",
    },
  },
  create(context) {
    const [options] = context.options;
    /** @type {Record<string, number>} */
    const legacy = options?.legacy ?? {};
    const relativePath = relativeLintPath(context.cwd, context.filename);
    if (TEST_FILE.test(relativePath)) return {};
    const allowed = legacy[relativePath] ?? 0;
    /** @type {import("estree").Node[]} */
    const findings = [];

    /** @param {import("estree").Node & { source?: unknown }} node */
    const fromDatabase = (node) =>
      isDatabaseModule(
        node.source && typeof node.source === "object" && "value" in node.source
          ? node.source.value
          : undefined,
        context.filename,
        context.cwd,
      );

    return {
      ImportDeclaration(node) {
        if (!fromDatabase(node) || ("importKind" in node && node.importKind === "type")) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            findings.push(specifier);
          } else if (
            specifier.type === "ImportSpecifier" &&
            !("importKind" in specifier && specifier.importKind === "type") &&
            RAW_HANDLES.has(exportedName(specifier.imported) ?? "")
          ) {
            findings.push(specifier);
          }
        }
      },
      ExportNamedDeclaration(node) {
        if (!fromDatabase(node)) return;
        for (const specifier of node.specifiers) {
          if (RAW_HANDLES.has(exportedName(specifier.local) ?? "")) findings.push(specifier);
        }
      },
      ExportAllDeclaration(node) {
        if (fromDatabase(node)) findings.push(node);
      },
      ImportExpression(node) {
        if (fromDatabase(node)) findings.push(node);
      },
      "Program:exit"(program) {
        if (findings.length > allowed) {
          for (const node of findings) {
            context.report({
              node,
              messageId: allowed > 0 ? "legacyGrew" : "rawImport",
              data: { count: findings.length, allowed },
            });
          }
        } else if (findings.length < allowed) {
          context.report({
            node: program,
            loc: { line: 1, column: 0 },
            messageId: "legacyShrank",
            data: { count: findings.length, allowed },
          });
        }
      },
    };
  },
};
