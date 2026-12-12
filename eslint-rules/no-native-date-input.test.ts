import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/no-native-date-input";
const file = "src/components/recepcao/sample-dates.tsx";

async function messages(code: string, relativePath = file): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

describe("native date input lint", () => {
  it.each(["date", "time", "datetime-local"])('rejects type="%s"', async (type) => {
    const found = await messages(`export const A = () => <input type="${type}" />;\n`);

    expect(found).toHaveLength(1);
    expect(found[0]).toContain("DateField");
  });

  it("rejects the type written as an expression or passed to a component", async () => {
    const code =
      'export const A = () => <input type={"date"} />;\n' +
      'export const B = () => <TextField type="time" />;\n';

    expect(await messages(code)).toHaveLength(2);
  });

  it("accepts the kit's fields and other input types", async () => {
    const code =
      'import { DateField } from "@/components/ui/date-field";\n' +
      'export const A = () => <DateField value="" onValueChange={() => undefined} />;\n' +
      'export const B = () => <input type="text" />;\n';

    expect(await messages(code)).toEqual([]);
  });

  it("leaves tests free to render native inputs", async () => {
    expect(
      await messages(
        'export const A = () => <input type="date" />;\n',
        "src/components/recepcao/sample-dates.test.tsx",
      ),
    ).toEqual([]);
  });
});
