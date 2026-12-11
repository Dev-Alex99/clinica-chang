import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import { describe, expect, it } from "vitest";
import { apiRouteUsesHandler } from "./api-route-uses-handler.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });

const RULE = "clinica/api-route-uses-handler";
const routePath = "src/app/api/v1/example/route.ts";

async function findings(code: string, filePath = routePath): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, filePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const header = [
  'import { NextResponse } from "next/server";',
  'import { apiHandler } from "@/lib/http/api-handler";',
  "",
].join("\n");

describe("every /api/v1 route method goes through apiHandler", () => {
  it("allows methods exported as apiHandler(...) and other exports", async () => {
    const code = [
      header,
      'export const dynamic = "force-dynamic";',
      'export const GET = apiHandler("GET /api/v1/example", async () => NextResponse.json({ data: 1 }));',
      'export const POST = apiHandler("POST /api/v1/example", async (request: Request) => NextResponse.json(await request.json()));',
      "",
    ].join("\n");

    expect(await findings(code)).toBe(0);
  });

  it("fails on an exported function, a bare arrow and a re-export named after a method", async () => {
    const code = [
      header,
      "export async function GET(): Promise<NextResponse> {",
      "  return NextResponse.json({ data: 1 });",
      "}",
      "export const PATCH = async (): Promise<NextResponse> => NextResponse.json({});",
      "const remove = async (): Promise<NextResponse> => NextResponse.json({});",
      "export { remove as DELETE };",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(3);
  });

  it("only applies to /api/v1 route files", async () => {
    const code = [
      header,
      "export async function GET(): Promise<NextResponse> {",
      "  return NextResponse.json({});",
      "}",
      "",
    ].join("\n");

    expect(await findings(code, "src/app/api/public/example/route.ts")).toBe(0);
    expect(await findings(code, "src/app/api/v1/example/helpers.ts")).toBe(0);
  });
});

describe("api-route-uses-handler closes the export bypasses (RuleTester)", () => {
  const tester = new RuleTester({
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  });
  const lines = (...source: string[]) => source.join("\n");
  const imported = 'import { apiHandler } from "@/lib/http/api-handler";';
  const wrap = (method: string) => ({ messageId: "wrap", data: { method } });

  tester.run("api-route-uses-handler", apiRouteUsesHandler, {
    valid: [
      lines(imported, 'export const GET = apiHandler("GET /x", async () => new Response());'),
      lines(
        'import { apiHandler as wrapRoute } from "@/lib/http/api-handler";',
        'export const GET = wrapRoute("GET /x", async () => new Response());',
      ),
      lines(
        imported,
        'const list = apiHandler("GET /x", async () => new Response());',
        "export { list as GET };",
      ),
      'export * as helpers from "./helpers";',
    ],
    invalid: [
      { code: 'export * from "@/lib/x/handlers";', errors: [{ messageId: "exportAll" }] },
      {
        code: lines(
          "function apiHandler(route, handler) { return handler; }",
          'export const GET = apiHandler("GET /x", async () => new Response());',
        ),
        errors: [wrap("GET")],
      },
      {
        code: lines(
          'import { apiHandler } from "./my-handler";',
          'export const GET = apiHandler("GET /x", async () => new Response());',
        ),
        errors: [wrap("GET")],
      },
      { code: 'export { GET } from "@/lib/x/handlers";', errors: [wrap("GET")] },
      { code: 'export { list as POST } from "@/lib/x/handlers";', errors: [wrap("POST")] },
      {
        code: lines(
          'import { handlers } from "./h";',
          "export const { GET, POST: post, ...rest } = handlers;",
        ),
        errors: [wrap("GET")],
      },
      {
        code: lines('import { handlers } from "./h";', "export const { a: POST } = handlers;"),
        errors: [wrap("POST")],
      },
      {
        code: lines(
          imported,
          "const list = async () => new Response();",
          "export { list as GET };",
        ),
        errors: [wrap("GET")],
      },
      { code: "export class GET {}", errors: [wrap("GET")] },
    ],
  });
});
