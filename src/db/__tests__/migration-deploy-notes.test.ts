import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEPLOY_NOTES_BASELINE,
  hasDeployNote,
  migrationsNeedingDeployNote,
} from "@/db/migration-deploy-notes";

const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle");

describe("deploy note of a migration", () => {
  it("is a `-- Deploy:` line of the header comment", () => {
    expect(
      hasDeployNote("-- Spec 05, ticket 01: a table.\n-- Deploy: none.\nCREATE TABLE x ();"),
    ).toBe(true);
    expect(
      hasDeployNote("-- Deploy: stop the app before migrating.\nALTER TABLE x ADD y int;"),
    ).toBe(true);
  });

  it("is missing when the header has none, it is empty, or it comes after the first statement", () => {
    expect(hasDeployNote("-- Spec 05, ticket 01: a table.\nCREATE TABLE x ();")).toBe(false);
    expect(hasDeployNote("CREATE TABLE x ();")).toBe(false);
    expect(hasDeployNote("-- Deploy:\nCREATE TABLE x ();")).toBe(false);
    expect(hasDeployNote("CREATE TABLE x ();\n-- Deploy: none.")).toBe(false);
  });

  it("is required only after the baseline migration", () => {
    expect(
      migrationsNeedingDeployNote(
        ["0062_spec04_review_integrity.sql", "0063_payload_schemas.sql", "0064_next.sql"],
        63,
      ),
    ).toEqual(["0063_payload_schemas.sql", "0064_next.sql"]);
  });

  it("is in every migration after the baseline", () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql"));
    const missing = migrationsNeedingDeployNote(files, DEPLOY_NOTES_BASELINE).filter(
      (name) => !hasDeployNote(readFileSync(resolve(MIGRATIONS_DIR, name), "utf8")),
    );
    expect(
      missing,
      "Add a `-- Deploy: …` line to the header comment of each (see CODING_STANDARDS)",
    ).toEqual([]);
  });
});
