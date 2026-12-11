import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, inject, it } from "vitest";
import { assertRuntimeRoleIsRestricted } from "./runtime-role";
import { seedDatabaseUrl } from "./seed-database";

const OWNER_URL = "postgresql://owner:secret@localhost:5432/clinica_chang_dev";
const APP_URL = `${OWNER_URL}?options=-c%20role%3Dclinica_chang_app`;

function envExample(): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(resolve(process.cwd(), ".env.example"), "utf8").split(/\r?\n/)) {
    const eqIndex = line.indexOf("=");
    if (!line.startsWith("#") && eqIndex > 0) {
      values[line.slice(0, eqIndex).trim()] = line.slice(eqIndex + 1).trim();
    }
  }
  return values;
}

/** The test database reached with the connection options (role) of a documented URL. */
function onTestDatabase(documentedUrl: string): string {
  const target = new URL(inject("testDatabaseUrl"));
  target.search = new URL(documentedUrl).search;
  return target.toString();
}

describe("seed database URL", () => {
  it("seeds with the schema owner's MIGRATION_DATABASE_URL, since the app's DATABASE_URL cannot create clinics", () => {
    expect(seedDatabaseUrl({ DATABASE_URL: APP_URL, MIGRATION_DATABASE_URL: OWNER_URL })).toBe(
      OWNER_URL,
    );
  });

  it("falls back to DATABASE_URL when no owner URL is configured (E2E passes the owner there)", () => {
    expect(seedDatabaseUrl({ DATABASE_URL: OWNER_URL, MIGRATION_DATABASE_URL: "" })).toBe(
      OWNER_URL,
    );
  });

  it("refuses to guess when neither URL is configured", () => {
    expect(() => seedDatabaseUrl({})).toThrow(/MIGRATION_DATABASE_URL/);
  });
});

describe(".env.example for local development", () => {
  it("runs `pnpm dev` as the application role, which the start-up guard accepts", async () => {
    const role = await assertRuntimeRoleIsRestricted(
      onTestDatabase(envExample().DATABASE_URL ?? ""),
    );
    expect(role).toEqual({ name: "clinica_chang_app", rlsEnforced: true });
  });

  it("migrates and seeds as the schema owner, on the same local database as the app", () => {
    const example = envExample();
    const app = new URL(example.DATABASE_URL ?? "");
    const owner = new URL(seedDatabaseUrl(example));
    expect(owner.search).toBe("");
    expect(`${owner.host}${owner.pathname}`).toBe(`${app.host}${app.pathname}`);
  });
});
