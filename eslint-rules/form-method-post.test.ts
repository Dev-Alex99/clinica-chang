import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/form-method-post";

async function messages(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

const file = "src/components/auth/sample-form.tsx";

describe("form method lint", () => {
  it("rejects a raw <form> without a method", async () => {
    const found = await messages(
      file,
      'export const A = () => <form noValidate><input type="password" name="p" /></form>;\n',
    );

    expect(found).toHaveLength(1);
    expect(found[0]).toContain('method="post"');
  });

  it.each([
    'method="get"',
    "method={method}",
    'method={"get"}',
    "method",
    'method="post" action="/login?email=x"',
  ])("rejects <form %s>", async (attributes) => {
    const code = `const method = "post";\nexport const A = () => <form noValidate ${attributes} />;\n`;

    expect(await messages(file, code)).toHaveLength(1);
  });

  it("rejects a method that a spread could override", async () => {
    const code =
      'export const A = (props: object) => <form noValidate method="post" {...props} />;\n';

    expect(await messages(file, code)).toHaveLength(1);
  });

  it('accepts method="post" in any case, and the kit\'s Form', async () => {
    const code =
      'import { Form } from "@/components/ui/form";\n' +
      'export const A = () => <form noValidate method="post" />;\n' +
      'export const B = () => <form noValidate method={"POST"} action="/login" />;\n' +
      'export const C = (props: object) => <form {...props} noValidate method="post" />;\n' +
      'export const E = (props: object) => <form {...props} method="post" action={undefined} noValidate />;\n' +
      "export const D = () => <Form onSubmit={() => undefined}>x</Form>;\n";

    expect(await messages(file, code)).toEqual([]);
  });
});
