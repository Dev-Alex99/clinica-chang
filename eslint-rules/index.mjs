// @ts-check
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { apiRouteUsesHandler } from "./api-route-uses-handler.mjs";
import { formMethodPost } from "./form-method-post.mjs";
import { formNoNativeValidation } from "./form-no-native-validation.mjs";
import { maxLinesRatchet } from "./max-lines-ratchet.mjs";
import { noApiJsonCast } from "./no-api-json-cast.mjs";
import { noConcurrentTransactionQueries } from "./no-concurrent-transaction-queries.mjs";
import { noHardcodedClinicName } from "./no-hardcoded-clinic-name.mjs";
import { noNativeDateInput } from "./no-native-date-input.mjs";
import { noRatchetDisable } from "./no-ratchet-disable.mjs";
import { noRawDbImport } from "./no-raw-db-import.mjs";
import { noTinyText } from "./no-tiny-text.mjs";
import { noUnlockedCheckThenInsert } from "./no-unlocked-check-then-insert.mjs";
import { radiusScale } from "./radius-scale.mjs";
import { payloadVersionDispatch } from "./payload-version-dispatch.mjs";
import { parseRatchets } from "./ratchets-file.mjs";

/** Default cap for any file that is not in the legacy list. */
export const MAX_LINES = 600;

export const MAX_LINES_RULE = "clinica/max-lines-ratchet";
export const API_JSON_CAST_RULE = "clinica/no-api-json-cast";
export const NO_RATCHET_DISABLE_RULE = "clinica/no-ratchet-disable";
export const CONCURRENT_TX_QUERIES_RULE = "clinica/no-concurrent-transaction-queries";
export const API_ROUTE_HANDLER_RULE = "clinica/api-route-uses-handler";
export const CHECK_THEN_INSERT_RULE = "clinica/no-unlocked-check-then-insert";
export const RAW_DB_IMPORT_RULE = "clinica/no-raw-db-import";
export const HARDCODED_CLINIC_NAME_RULE = "clinica/no-hardcoded-clinic-name";
export const PAYLOAD_VERSION_DISPATCH_RULE = "clinica/payload-version-dispatch";
export const TINY_TEXT_RULE = "clinica/no-tiny-text";
export const RADIUS_SCALE_RULE = "clinica/radius-scale";
export const NATIVE_VALIDATION_RULE = "clinica/form-no-native-validation";
export const NATIVE_DATE_INPUT_RULE = "clinica/no-native-date-input";
export const FORM_METHOD_POST_RULE = "clinica/form-method-post";

/** The one module that tells specialty payload versions apart (env/03). */
export const PAYLOAD_VERSION_SEAM = "src/lib/clinical/versioned-payload.ts";

/**
 * Where the first clinic's name may still be written: the platform name's default, the dev seed
 * (which creates that clinic) and tests, whose fixtures name clinics freely.
 */
export const CLINIC_NAME_OWNERS = [
  "src/lib/env.ts",
  "src/db/seed*.ts",
  "src/**/*.test.{ts,tsx}",
  "src/**/__tests__/**",
  "src/test/**",
];

/** Project source whose size is capped (root config files are left out). */
export const MAX_LINES_FILES = ["src/**", "e2e/**", "scripts/**", "eslint-rules/**"];

/** Interface code whose class names set font sizes (spec 05, D2). */
export const TINY_TEXT_FILES = ["src/**/*.{ts,tsx}"];

/** Interface code whose class names set corner radii (spec 09/01); test strings are prose. */
export const RADIUS_SCALE_FILES = ["src/**/*.{ts,tsx}"];
export const RADIUS_SCALE_IGNORES = ["src/**/*.test.{ts,tsx}", "src/test/**"];

/** Interface code that renders forms (spec 06, F01); tests render whatever they need. */
export const NATIVE_VALIDATION_FILES = ["src/**/*.tsx"];
export const NATIVE_VALIDATION_IGNORES = ["src/**/*.test.tsx", "src/test/**"];

/** Application code that consumes API responses. */
export const API_JSON_CAST_FILES = ["src/**/*.{ts,tsx}"];

/** Code that could query clinic tables; it must go through a TenantScope (spec 02, D4). */
export const RAW_DB_IMPORT_FILES = ["src/**/*.{ts,tsx}", "e2e/**/*.ts"];

/**
 * The database module itself (it defines the raw handle and builds TenantScope on it) and the
 * operator CLI's owner connection, which brands the `MIGRATION_DATABASE_URL` pool as a platform handle.
 */
export const RAW_DB_HANDLE_OWNERS = [
  "src/db/index.ts",
  "src/db/tenant-scope.ts",
  "src/cli/owner-database.ts",
];

export const RATCHETS_FILE = path.join(import.meta.dirname, "ratchets.json");

/** @typedef {import("./ratchets-file.mjs").Ratchets} Ratchets */

/** @type {import("eslint").ESLint.Plugin} */
export const clinicaPlugin = {
  meta: { name: "clinica" },
  rules: {
    "api-route-uses-handler": apiRouteUsesHandler,
    "form-method-post": formMethodPost,
    "form-no-native-validation": formNoNativeValidation,
    "max-lines-ratchet": maxLinesRatchet,
    "no-api-json-cast": noApiJsonCast,
    "no-concurrent-transaction-queries": noConcurrentTransactionQueries,
    "no-hardcoded-clinic-name": noHardcodedClinicName,
    "no-native-date-input": noNativeDateInput,
    "no-ratchet-disable": noRatchetDisable,
    "no-raw-db-import": noRawDbImport,
    "no-tiny-text": noTinyText,
    "no-unlocked-check-then-insert": noUnlockedCheckThenInsert,
    "payload-version-dispatch": payloadVersionDispatch,
    "radius-scale": radiusScale,
  },
};

/**
 * Names another ratchets file for the lint to read in place of `ratchets.json`: only the tests
 * set it, to check the lint against allowances of their own instead of the real debt.
 */
export const RATCHETS_FILE_ENV = "CLINICA_RATCHETS_FILE";

/**
 * @param {string} repoRoot
 * @param {string} [ratchetsFile]
 * @returns {Ratchets}
 */
export function readRatchets(repoRoot, ratchetsFile = RATCHETS_FILE) {
  const text = readFileSync(ratchetsFile, "utf8");
  const ratchets =
    ratchetsFile === RATCHETS_FILE ? parseRatchets(text) : parseRatchets(text, ratchetsFile);
  const missing = [
    ...Object.keys(ratchets.maxLines),
    ...Object.keys(ratchets.apiJsonCasts),
    ...Object.keys(ratchets.rawDbImports ?? {}),
    ...Object.keys(ratchets.tinyText ?? {}),
    ...Object.keys(ratchets.nativeValidation ?? {}),
    ...Object.keys(ratchets.offScaleRadius ?? {}),
  ].filter((relativePath) => !existsSync(path.join(repoRoot, relativePath)));
  if (missing.length > 0) {
    throw new Error(
      `eslint-rules/ratchets.json lists files that no longer exist: ${[...new Set(missing)].join(", ")}. ` +
        "Run `pnpm lint:ratchets` to prune them.",
    );
  }
  return ratchets;
}

/**
 * Set to `1` by `pnpm lint:ratchets`: the lint then runs with no legacy allowances, so every
 * oversized file and every finding is reported (and counted) within the rules' real file scopes.
 */
export const RATCHETS_MEASURE_ENV = "CLINICA_RATCHETS_MEASURE";

/**
 * The allowances the lint should apply: the recorded ones, or none while measuring.
 *
 * @param {string} repoRoot
 * @returns {Ratchets}
 */
export function ratchetsForLint(repoRoot) {
  return process.env[RATCHETS_MEASURE_ENV] === "1"
    ? {
        maxLines: {},
        apiJsonCasts: {},
        rawDbImports: {},
        tinyText: {},
        nativeValidation: {},
        offScaleRadius: {},
      }
    : readRatchets(repoRoot, process.env[RATCHETS_FILE_ENV] ?? RATCHETS_FILE);
}

/**
 * Flat-config entries for the debt ratchets.
 *
 * @param {Ratchets} ratchets
 * @returns {import("eslint").Linter.Config[]}
 */
export function ratchetConfig(ratchets) {
  return [
    {
      plugins: { clinica: clinicaPlugin },
      // A directive that suppresses nothing is an error, so stale exemptions cannot pile up.
      linterOptions: { reportUnusedDisableDirectives: "error" },
      rules: {
        [NO_RATCHET_DISABLE_RULE]: "error",
      },
    },
    {
      // pg runs one query at a time per client, so `Promise.all` over a transaction only hides order.
      files: ["src/**/*.{ts,tsx}"],
      rules: {
        [CONCURRENT_TX_QUERIES_RULE]: "error",
      },
    },
    {
      // A read-then-insert on one transaction races without a lock taken before the read (§4.2).
      files: ["src/**/*.{ts,tsx}"],
      ignores: ["src/**/*.test.{ts,tsx}", "src/test/**"],
      rules: {
        [CHECK_THEN_INSERT_RULE]: "error",
      },
    },
    {
      // Every /api/v1 method maps its errors through apiHandler (src/lib/http/api-handler.ts).
      files: ["src/app/api/v1/**/route.ts"],
      rules: {
        [API_ROUTE_HANDLER_RULE]: "error",
      },
    },
    {
      // A payload version is told apart in one module, so a new version reaches every reader (env/03).
      files: ["src/**/*.{ts,tsx}"],
      ignores: [PAYLOAD_VERSION_SEAM, "src/**/*.test.{ts,tsx}", "src/test/**"],
      rules: {
        [PAYLOAD_VERSION_DISPATCH_RULE]: "error",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      ignores: CLINIC_NAME_OWNERS,
      rules: {
        [HARDCODED_CLINIC_NAME_RULE]: "error",
      },
    },
    {
      files: MAX_LINES_FILES,
      rules: {
        [MAX_LINES_RULE]: ["error", { max: MAX_LINES, legacy: ratchets.maxLines }],
      },
    },
    {
      files: API_JSON_CAST_FILES,
      rules: {
        [API_JSON_CAST_RULE]: ["error", { legacy: ratchets.apiJsonCasts }],
      },
    },
    {
      files: RAW_DB_IMPORT_FILES,
      ignores: RAW_DB_HANDLE_OWNERS,
      rules: {
        [RAW_DB_IMPORT_RULE]: ["error", { legacy: ratchets.rawDbImports ?? {} }],
      },
    },
    {
      files: TINY_TEXT_FILES,
      rules: {
        [TINY_TEXT_RULE]: ["error", { legacy: ratchets.tinyText ?? {} }],
      },
    },
    {
      files: NATIVE_VALIDATION_FILES,
      ignores: NATIVE_VALIDATION_IGNORES,
      rules: {
        [NATIVE_VALIDATION_RULE]: ["error", { legacy: ratchets.nativeValidation ?? {} }],
      },
    },
    {
      // Corners come from the DESIGN.md scale: md controls, lg panels, full badges (spec 09/01).
      files: RADIUS_SCALE_FILES,
      ignores: RADIUS_SCALE_IGNORES,
      rules: {
        [RADIUS_SCALE_RULE]: ["error", { legacy: ratchets.offScaleRadius ?? {} }],
      },
    },
    {
      // Dates and times go through DateField/TimeField, pt-BR in any browser (spec 06, F02).
      files: NATIVE_VALIDATION_FILES,
      ignores: NATIVE_VALIDATION_IGNORES,
      rules: {
        [NATIVE_DATE_INPUT_RULE]: "error",
      },
    },
    {
      // Sent before React hydrates, a GET form puts its fields in the URL (QA 06/10): no allowance.
      files: NATIVE_VALIDATION_FILES,
      ignores: NATIVE_VALIDATION_IGNORES,
      rules: {
        [FORM_METHOD_POST_RULE]: "error",
      },
    },
  ];
}
