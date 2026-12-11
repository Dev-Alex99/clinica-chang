import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** The single psychology fact the encounter service is allowed to ask for. */
const ALLOWED_PSYCHOLOGY_IMPORT = "hasSignedPsychologyRecordForEncounter";

interface ImportedBinding {
  readonly file: string;
  readonly moduleSpecifier: string;
  /** Named bindings as written in the source; `*` for a namespace import, `default` for a default import. */
  readonly name: string;
}

function encounterServiceSources(): readonly string[] {
  const directory = path.resolve(__dirname);
  return readdirSync(directory)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => path.join(directory, file));
}

function importedBindings(file: string): readonly ImportedBinding[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const bindings: ImportedBinding[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) {
      continue;
    }
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier)) {
      continue;
    }
    const record = (name: string): void => {
      bindings.push({ file: path.basename(file), moduleSpecifier: specifier.text, name });
    };
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause === undefined || !ts.isNamedExports(clause)) {
        record("*");
      } else {
        clause.elements.forEach((element) => record((element.propertyName ?? element.name).text));
      }
      continue;
    }
    const clause = statement.importClause;
    if (clause === undefined) {
      record("*");
      continue;
    }
    if (clause.name !== undefined) {
      record("default");
    }
    const named = clause.namedBindings;
    if (named !== undefined && ts.isNamespaceImport(named)) {
      record("*");
    } else if (named !== undefined) {
      named.elements.forEach((element) => record((element.propertyName ?? element.name).text));
    }
  }
  return bindings;
}

describe("encounter service psychology boundary", () => {
  const files = encounterServiceSources();
  const bindings = files.flatMap(importedBindings);

  it("imports nothing from the psychology modules except the signed-record check", () => {
    const fromPsychology = bindings.filter((binding) => /psycholog/i.test(binding.moduleSpecifier));

    expect(fromPsychology.length).toBeGreaterThan(0);
    expect(fromPsychology.filter((binding) => binding.name !== ALLOWED_PSYCHOLOGY_IMPORT)).toEqual(
      [],
    );
  });

  it("never names the psychology tables, through the schema or in raw SQL", () => {
    expect(bindings.filter((binding) => /^psycholog/i.test(binding.name))).toEqual([]);
    // A namespace import of the schema would reach the psychology tables without naming them.
    expect(
      bindings.filter(
        (binding) => binding.name === "*" && binding.moduleSpecifier.startsWith("@/db"),
      ),
    ).toEqual([]);
    const mentionsTable = files.filter((file) =>
      /psychology_record/i.test(readFileSync(file, "utf8")),
    );
    expect(mentionsTable.map((file) => path.basename(file))).toEqual([]);
  });
});
