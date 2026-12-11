import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import { ratchetConfig, ratchetsForLint } from "./eslint-rules/index.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      ".next-e2e/**",
      "node_modules/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "drizzle/**",
      "next-env.d.ts",
      // Agent worktrees are full copies of the repo; scratch notes are not code.
      ".claude/**",
      ".scratch/**",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // Layout belongs to Prettier (`pnpm format`): turn off the stylistic rules it would fight.
  eslintConfigPrettier,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "no-console": "error",
    },
  },
  {
    // audit_logs rows are written only through recordAuditEvent (clinic events, TenantTx) and
    // recordPlatformAuditEvent (account events, PlatformTx), which type the action and resource
    // codes. The seed writes fixed demo rows; tests insert legacy rows on purpose.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/lib/audit/audit-service.ts",
      "src/db/seed-demo-records.ts",
      "src/**/*.test.{ts,tsx}",
      "src/**/__tests__/**",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='insert']:matches([arguments.0.name='auditLogs'], [arguments.0.property.name='auditLogs'])",
          message:
            "Write audit_logs through recordAuditEvent or recordPlatformAuditEvent (src/lib/audit/audit-service.ts), not with a direct insert.",
        },
        {
          // Review N6: the chart is the proof the reads and writes take, so the check cannot be skipped.
          selector:
            "ExpressionStatement > AwaitExpression > CallExpression[callee.name=/^open(Patient|Encounter)Chart$/]",
          message:
            "Keep the PatientChart (`const chart = await openPatientChart(...)`) and key the clinical reads and writes on it (`chart.patientId`, or pass `chart`).",
        },
      ],
    },
  },
  ...ratchetConfig(ratchetsForLint(__dirname)),
];

export default eslintConfig;
