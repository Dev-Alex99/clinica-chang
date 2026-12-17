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

const browserDialogGlobals = ["alert", "confirm", "prompt"].map((name) => ({
  name,
  message: "Use useConfirm() or ConfirmDialog from src/components/ui, not a browser dialog.",
}));

// A bare EventSource stays CLOSED for good after one refused reconnect (a 502 during a deploy):
// the TV panel showed calls up to 30 s late for the rest of the day (reliability audit 2026-12-16).
const liveStreamGlobal = {
  name: "EventSource",
  message:
    "Open the live queue stream with useQueueStream (src/lib/client/use-queue-stream.ts), which reconnects and catches up.",
};

// Clinical text kept in the browser goes only through the encrypted local-draft vault: a key per
// user and clinic, non-extractable, wiped on sign-out and after 24 h (ticket fiabilidad/01).
const browserDatabaseGlobal = {
  name: "indexedDB",
  message:
    "Keep draft text in the browser only through localDrafts (src/lib/client/local-draft), which encrypts it per user and clinic.",
};

// A bare fetch can wait minutes on a half-open connection, keeping its button busy and blocking
// the queue's other actions (reliability audit 2026-12-16, finding 19). Client requests end.
const requestMessage =
  "Use apiFetch (src/lib/client/api-fetch.ts) or, without a session, timedFetch (src/lib/client/timed-fetch.ts): both abort after their timeout.";
const requestGlobal = { name: "fetch", message: requestMessage };

const browserDialogProperties = ["window", "globalThis", "self"].flatMap((object) =>
  ["alert", "confirm", "prompt"].map((property) => ({
    object,
    property,
    message: "Use useConfirm() or ConfirmDialog from src/components/ui, not a browser dialog.",
  })),
);
const requestProperties = ["window", "globalThis", "self"].map((object) => ({
  object,
  property: "fetch",
  message: requestMessage,
}));

// Browser code: components, client helpers and pages. Route handlers and server modules may
// call other services with fetch.
const clientFiles = [
  "src/components/**/*.{ts,tsx}",
  "src/lib/client/**/*.{ts,tsx}",
  "src/app/**/*.tsx",
];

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
      // The browser's own dialogs ("Cancel/OK" in English, unstyled) never reach the user: ask
      // with useConfirm()/ConfirmDialog (src/components/ui). The `beforeunload` prompt is the only
      // browser dialog left, and it is not called this way.
      "no-alert": "error",
      "no-restricted-globals": [
        "error",
        ...browserDialogGlobals,
        liveStreamGlobal,
        browserDatabaseGlobal,
      ],
      "no-restricted-properties": ["error", ...browserDialogProperties],
    },
  },
  {
    // Every client request has a timeout: the one bare fetch is timedFetch's own.
    files: clientFiles,
    ignores: ["src/lib/client/timed-fetch.ts", "src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...browserDialogGlobals,
        liveStreamGlobal,
        requestGlobal,
        browserDatabaseGlobal,
      ],
      "no-restricted-properties": ["error", ...browserDialogProperties, ...requestProperties],
    },
  },
  {
    // The live queue stream's one owner: it reopens a stream the server refused and catches up on
    // open (reliability audit 2026-12-16).
    files: ["src/lib/client/use-queue-stream.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...browserDialogGlobals,
        requestGlobal,
        browserDatabaseGlobal,
      ],
    },
  },
  {
    // Tests stub the network and the live stream.
    files: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": ["error", ...browserDialogGlobals, browserDatabaseGlobal],
    },
  },
  {
    // The vault's one IndexedDB handle (ticket fiabilidad/01); it still sends no bare request.
    files: ["src/lib/client/local-draft/local-drafts.ts"],
    rules: {
      "no-restricted-globals": ["error", ...browserDialogGlobals, liveStreamGlobal, requestGlobal],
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
  {
    // A click that navigated from a prefetch was sometimes dropped by the router: links go
    // through AppLink, which never prefetches (wiki environment/lost-link-clicks-after-prefetch).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/app-link.tsx", "src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message:
                "Link with AppLink (src/components/ui/app-link.tsx), which never prefetches.",
            },
          ],
        },
      ],
    },
  },
  {
    // Every spec runs under the fixture that fails on native dialogs and console errors.
    files: ["e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@playwright/test",
              message: "Import test and expect from ./support/test, which watches the browser.",
            },
          ],
        },
      ],
    },
  },
  ...ratchetConfig(ratchetsForLint(__dirname)),
];

export default eslintConfig;
