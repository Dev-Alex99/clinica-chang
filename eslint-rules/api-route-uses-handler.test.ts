import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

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
    const code = [header, "export async function GET(): Promise<NextResponse> {", "  return NextResponse.json({});", "}", ""].join("\n");

    expect(await findings(code, "src/app/api/public/example/route.ts")).toBe(0);
    expect(await findings(code, "src/app/api/v1/example/helpers.ts")).toBe(0);
  });
});
