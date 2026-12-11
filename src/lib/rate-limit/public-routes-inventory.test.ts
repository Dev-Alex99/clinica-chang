import { readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import { isPublicRateLimited, PUBLIC_RATE_LIMITS, withPublicRateLimit } from "./public-route";

const PUBLIC_API_ROOT = resolve(__dirname, "../../app/api/public");

/** Public routes allowed without the rate-limit wrapper, with the reason. */
const EXEMPT_PUBLIC_ROUTES: ReadonlyMap<string, string> = new Map([
  ["painel/status", "Authenticated by the paired TV device cookie or a staff session."],
]);

const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

function findRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return findRouteFiles(path);
    }
    return /^route\.(ts|tsx|js)$/.test(entry.name) ? [path] : [];
  });
}

/** Names `<route>#<METHOD>` for every exported handler that is not wrapped. */
function findUnprotectedHandlers(route: string, routeModule: unknown): string[] {
  if (typeof routeModule !== "object" || routeModule === null) {
    return [`${route}#<module>`];
  }
  const exports = new Map(Object.entries(routeModule));
  return HTTP_METHODS.filter(
    (method) => exports.has(method) && !isPublicRateLimited(exports.get(method)),
  ).map((method) => `${route}#${method}`);
}

describe("Public routes inventory", () => {
  const routeFiles = findRouteFiles(PUBLIC_API_ROOT);
  const routes = routeFiles.map((file) =>
    relative(PUBLIC_API_ROOT, file).split(sep).slice(0, -1).join("/"),
  );

  it("finds the public route modules", () => {
    expect(routes).toEqual(
      expect.arrayContaining(["termo/[token]/sign", "cep/[cep]", "painel/status"]),
    );
  });

  it("wraps every handler of every non-exempt public route with the rate limit", async () => {
    const unprotected: string[] = [];

    for (const [index, file] of routeFiles.entries()) {
      const route = routes[index] ?? file;
      if (EXEMPT_PUBLIC_ROUTES.has(route)) {
        continue;
      }
      const routeModule: unknown = await import(file);
      unprotected.push(...findUnprotectedHandlers(route, routeModule));
    }

    expect(unprotected).toEqual([]);
  });

  it("only exempts routes that exist", () => {
    for (const exempt of EXEMPT_PUBLIC_ROUTES.keys()) {
      expect(routes).toContain(exempt);
    }
  });

  it("flags a new public route whose handler is not wrapped", () => {
    const unwrapped = async () => NextResponse.json({});
    const wrapped = withPublicRateLimit(PUBLIC_RATE_LIMITS.cepLookup, unwrapped);

    expect(findUnprotectedHandlers("novo/[token]", { GET: wrapped, POST: unwrapped })).toEqual([
      "novo/[token]#POST",
    ]);
  });
});
