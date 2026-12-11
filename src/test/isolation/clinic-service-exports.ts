import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * The public operations of the clinic services: every function exported from a non-test module
 * under `src/lib` whose first parameter is a `TenantScope`. Each one must have a service probe in
 * the isolation suite; a new export without one fails the coverage test, naming it.
 */
export interface ClinicServiceExport {
  /** Path from the repository root, e.g. `src/lib/patients/patient-service.ts`. */
  readonly modulePath: string;
  readonly exportName: string;
}

const SERVICES_ROOT = "src/lib";
const SCOPE_TYPE = "TenantScope";

async function sourceFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(path)));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function takesScopeFirst(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
  source: ts.SourceFile,
): boolean {
  return parameters[0]?.type?.getText(source) === SCOPE_TYPE;
}

function scopeFirstExports(source: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of source.statements) {
    if (!isExported(statement)) {
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      if (takesScopeFirst(statement.parameters, source)) {
        names.push(statement.name.text);
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
          takesScopeFirst(initializer.parameters, source)
        ) {
          names.push(declaration.name.text);
        }
      }
    }
  }
  return names;
}

/** Lists the clinic service exports, reading the sources under `src/lib` of `repositoryRoot`. */
export async function listClinicServiceExports(
  repositoryRoot: string,
): Promise<ClinicServiceExport[]> {
  const exports: ClinicServiceExport[] = [];
  for (const file of await sourceFiles(join(repositoryRoot, SERVICES_ROOT))) {
    const text = await readFile(file, "utf8");
    if (!text.includes(SCOPE_TYPE)) {
      continue;
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const modulePath = relative(repositoryRoot, file);
    exports.push(...scopeFirstExports(source).map((exportName) => ({ modulePath, exportName })));
  }
  return exports.sort((left, right) =>
    `${left.modulePath}#${left.exportName}`.localeCompare(
      `${right.modulePath}#${right.exportName}`,
    ),
  );
}
