import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { API_ROUTE_GUARDS } from "./route-guards";

const REPOSITORY_ROOT = resolve(__dirname, "../../..");
const API_ROOT = join(REPOSITORY_ROOT, "src/app/api/v1");
const HANDLER = /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g;

async function routeFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await routeFiles(path)));
    } else if (entry.name === "route.ts") {
      files.push(path);
    }
  }
  return files;
}

/** `METHOD /api/v1/...` for every handler exported by a route file. */
async function apiRouteMethods(): Promise<string[]> {
  const methods: string[] = [];
  for (const file of await routeFiles(API_ROOT)) {
    const path = `/${relative(join(REPOSITORY_ROOT, "src/app"), file).split(sep).slice(0, -1).join("/")}`;
    for (const match of (await readFile(file, "utf8")).matchAll(HANDLER)) {
      methods.push(`${match[1]} ${path}`);
    }
  }
  return methods.sort();
}

/**
 * Spec 03, ticket 20: every API route method says how it guards a patient's clinical data, so a
 * new route cannot ship without deciding. A `chart` route carries the probes that the integration
 * suite runs without and with chart access; an `exempt` one says why it needs none.
 */
describe("chart access: classification of every API route", () => {
  it("finds the API routes in the sources", async () => {
    const methods = await apiRouteMethods();

    expect(methods.length).toBeGreaterThan(100);
    expect(methods).toContain("GET /api/v1/clinical-records");
  });

  it("classifies every route method, and only existing ones", async () => {
    const methods = await apiRouteMethods();
    const classified = Object.keys(API_ROUTE_GUARDS).sort();

    expect(methods.filter((method) => !classified.includes(method))).toEqual([]);
    expect(classified.filter((method) => !methods.includes(method))).toEqual([]);
  });

  it("gives every chart route at least one probe and every exemption a reason", () => {
    for (const [method, guard] of Object.entries(API_ROUTE_GUARDS)) {
      if (guard.guard === "chart") {
        expect(guard.probes.length, method).toBeGreaterThan(0);
      } else {
        expect(guard.reason.length, method).toBeGreaterThan(10);
      }
    }
  });
});
