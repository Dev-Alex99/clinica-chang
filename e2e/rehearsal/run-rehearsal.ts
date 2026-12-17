import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_REHEARSAL_CREDENTIALS_FILE,
  readRehearsalCredentialsFile,
  RehearsalCredentialsError,
} from "../../src/lib/platform/rehearsal-credentials";

const USAGE = `Usage: pnpm rehearsal --base-url <url> --report <file.md>
                      [--credentials <file>] [--allow-unknown-backup]
  Runs the simulated clinic day (e2e/rehearsal) against <url>, inside "Clínica Ensaio CuraDesk"
  only, and writes the timed Markdown report to <file.md>. Credentials default to
  ${DEFAULT_REHEARSAL_CREDENTIALS_FILE}. --allow-unknown-backup accepts a server without the
  backup sidecar (a local build); production must report its backup as ok.
`;

/** `pnpm rehearsal`: validates the arguments and the credentials file, then runs Playwright. */
function main(): number {
  let values;
  try {
    ({ values } = parseArgs({
      args: process.argv.slice(2),
      strict: true,
      options: {
        "base-url": { type: "string" },
        report: { type: "string" },
        credentials: { type: "string" },
        "allow-unknown-backup": { type: "boolean" },
      },
    }));
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  const baseUrl = values["base-url"];
  const report = values.report;
  if (baseUrl === undefined || report === undefined || !URL.canParse(baseUrl)) {
    process.stderr.write(USAGE);
    return 2;
  }
  const credentialsFile = resolve(values.credentials ?? DEFAULT_REHEARSAL_CREDENTIALS_FILE);
  try {
    readRehearsalCredentialsFile(credentialsFile);
  } catch (error: unknown) {
    if (error instanceof RehearsalCredentialsError) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
  const reportFile = resolve(report);
  const result = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "--config", "playwright.rehearsal.config.ts"],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        REHEARSAL_BASE_URL: baseUrl,
        REHEARSAL_CREDENTIALS_FILE: credentialsFile,
        REHEARSAL_REPORT_FILE: reportFile,
        REHEARSAL_ALLOW_UNKNOWN_BACKUP: values["allow-unknown-backup"] === true ? "1" : "0",
      },
    },
  );
  process.stdout.write(`Rehearsal report: ${reportFile}\n`);
  return result.status ?? 1;
}

process.exitCode = main();
