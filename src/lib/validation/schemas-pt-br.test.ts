import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ZodIssue, ZodTypeAny } from "zod";
import "./zod-pt-br";

/**
 * Walks every exported Zod schema of the shared schema modules with invalid inputs and fails when
 * an issue still carries Zod's English default message (qa 06/05): a new bound without a message
 * must come out in pt-BR, through `zod-pt-br.ts`.
 */

const LIB_ROOT = resolve(__dirname, "..");

/** Modules outside the `*-schemas.ts` naming that export schemas the API parses. */
const OTHER_SCHEMA_MODULES = [
  "clinical/forms/form-payload-schema.ts",
  "admin/clinic-settings-service.ts",
  "platform/clinic-provisioning.ts",
] as const;

function findSchemaModules(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return findSchemaModules(path);
    return entry.name.endsWith("-schemas.ts") ? [path] : [];
  });
}

const SCHEMA_MODULE_FILES = [
  ...findSchemaModules(LIB_ROOT),
  ...OTHER_SCHEMA_MODULES.map((file) => join(LIB_ROOT, file)),
];

const MAX_DEPTH = 4;
const MAX_INPUTS = 400;
const PRIMITIVE_BAD_VALUES: readonly unknown[] = [undefined, null, "x", 12345, true, {}, []];

/** A few invalid inputs for `schema`, each meant to raise a different kind of issue. */
function badInputs(schema: ZodTypeAny, depth: number): unknown[] {
  if (depth > MAX_DEPTH) return [...PRIMITIVE_BAD_VALUES];
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodReadonly ||
    schema instanceof z.ZodCatch
  ) {
    return badInputs(schema._def.innerType, depth);
  }
  if (schema instanceof z.ZodEffects) return badInputs(schema._def.schema, depth);
  if (schema instanceof z.ZodPipeline) {
    return [...badInputs(schema._def.in, depth), ...badInputs(schema._def.out, depth)];
  }
  if (schema instanceof z.ZodBranded) return badInputs(schema._def.type, depth);
  if (schema instanceof z.ZodLazy) return badInputs(schema._def.getter(), depth + 1);
  if (schema instanceof z.ZodNumber) {
    return ["x", -1e12, 1e12, 0.5, Number.POSITIVE_INFINITY, -1, 0];
  }
  if (schema instanceof z.ZodString) {
    return [42, "", " ", "x", "x".repeat(100_001), "not-a-uuid@", "2026-13-45"];
  }
  if (schema instanceof z.ZodObject) {
    const shape: Record<string, ZodTypeAny> = schema.shape;
    const inputs: unknown[] = ["x", {}, { unknownField: 1 }];
    for (const [key, child] of Object.entries(shape)) {
      for (const bad of badInputs(child, depth + 1).slice(0, 12)) {
        inputs.push({ [key]: bad });
      }
    }
    return inputs;
  }
  if (schema instanceof z.ZodArray) {
    const element: ZodTypeAny = schema._def.type;
    const elementInputs = badInputs(element, depth + 1).slice(0, 12);
    return [
      "x",
      [],
      Array.from({ length: 1_001 }, () => "x"),
      ...elementInputs.map((bad) => [bad]),
    ];
  }
  if (schema instanceof z.ZodRecord) {
    const value: ZodTypeAny = schema._def.valueType;
    return [
      "x",
      ...badInputs(value, depth + 1)
        .slice(0, 12)
        .map((bad) => ({ key: bad })),
    ];
  }
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    const options: readonly ZodTypeAny[] = schema.options;
    return [
      ...PRIMITIVE_BAD_VALUES,
      ...options.flatMap((option) => badInputs(option, depth + 1).slice(0, 12)),
    ];
  }
  if (schema instanceof z.ZodIntersection) {
    return [...badInputs(schema._def.left, depth + 1), ...badInputs(schema._def.right, depth + 1)];
  }
  if (schema instanceof z.ZodTuple) {
    const items: readonly ZodTypeAny[] = schema._def.items;
    return ["x", [], items.map(() => "x")];
  }
  if (schema instanceof z.ZodDate) return ["x", new Date(Number.NaN), new Date(0)];
  return [...PRIMITIVE_BAD_VALUES, "__invalid__"];
}

/** Every issue, including those of each branch of a failed union. */
function allIssues(issues: readonly ZodIssue[]): ZodIssue[] {
  return issues.flatMap((issue) =>
    issue.code === "invalid_union"
      ? [issue, ...issue.unionErrors.flatMap((error) => allIssues(error.issues))]
      : [issue],
  );
}

function isZodEnglishDefault(issue: ZodIssue): boolean {
  const english = z.defaultErrorMap(issue, { defaultError: "", data: undefined }).message;
  return english === issue.message;
}

interface ExportedSchema {
  readonly name: string;
  readonly schema: ZodTypeAny;
}

async function exportedSchemas(): Promise<ExportedSchema[]> {
  const schemas: ExportedSchema[] = [];
  for (const file of SCHEMA_MODULE_FILES) {
    const schemaModule: unknown = await import(file);
    if (typeof schemaModule !== "object" || schemaModule === null) continue;
    for (const [exportName, value] of Object.entries(schemaModule)) {
      if (value instanceof z.ZodType) {
        schemas.push({ name: `${relative(LIB_ROOT, file)}#${exportName}`, schema: value });
      }
    }
  }
  return schemas;
}

describe("shared schemas answer invalid input in pt-BR", () => {
  let schemas: ExportedSchema[];

  beforeAll(async () => {
    schemas = await exportedSchemas();
  });

  it("finds the exported schemas", () => {
    expect(SCHEMA_MODULE_FILES.length).toBeGreaterThan(10);
    expect(schemas.length).toBeGreaterThan(50);
  });

  it("never lets a Zod English default message through", async () => {
    const offenders = new Set<string>();
    for (const { name, schema } of schemas) {
      for (const input of badInputs(schema, 0).slice(0, MAX_INPUTS)) {
        const result = await schema.safeParseAsync(input).catch(() => undefined);
        if (result === undefined || result.success) continue;
        for (const issue of allIssues(result.error.issues)) {
          if (isZodEnglishDefault(issue)) {
            const path = issue.path.map((segment) => (typeof segment === "number" ? "*" : segment));
            offenders.add(`${name} [${path.join(".")}] ${issue.message}`);
          }
        }
      }
    }
    expect([...offenders]).toEqual([]);
  });

  it("words a bound without its own message in pt-BR", () => {
    const result = z.object({ amount: z.number().max(350) }).safeParse({ amount: 999 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Informe um valor menor ou igual a 350.");
  });
});
