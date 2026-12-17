import { parseArgs } from "node:util";
import {
  createRehearsalCredentialsFile,
  DEFAULT_REHEARSAL_CREDENTIALS_FILE,
  readRehearsalCredentialsFile,
  RehearsalCredentialsError,
  toProvisionPayload,
} from "@/lib/platform/rehearsal-credentials";
import type { TextSink } from "./clinic-admin";

export interface RehearsalCredentialsDependencies {
  readonly stdout: TextSink;
  readonly stderr: TextSink;
  /** `payload` refuses to write the secrets to a terminal: they must go into a pipe. */
  readonly stdoutIsTty: boolean;
}

export const REHEARSAL_CREDENTIALS_USAGE = `Usage:
  rehearsal:credentials init [--file <path>]
      Generates the rehearsal accounts' passwords and TOTP secrets into a new file
      (default ${DEFAULT_REHEARSAL_CREDENTIALS_FILE}, mode 600). Prints only its path.
  rehearsal:credentials payload [--file <path>]
      Writes the secrets as the JSON that "clinic-admin rehearsal-provision" reads on stdin.
      Only into a pipe: it refuses to print them to a terminal.
`;

/**
 * The operator's side of the rehearsal credentials (docs/14), run on their own machine with
 * `pnpm rehearsal:credentials`. Returns the exit code: 0 done, 1 refused, 2 usage.
 */
export function runRehearsalCredentials(
  argv: readonly string[],
  deps: RehearsalCredentialsDependencies,
): number {
  let command: string | undefined;
  let file: string;
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: { file: { type: "string" } },
    });
    command = positionals.length === 1 ? positionals[0] : undefined;
    file = values.file ?? DEFAULT_REHEARSAL_CREDENTIALS_FILE;
  } catch {
    deps.stderr.write(REHEARSAL_CREDENTIALS_USAGE);
    return 2;
  }
  try {
    switch (command) {
      case "init":
        createRehearsalCredentialsFile(file);
        deps.stdout.write(`Rehearsal credentials written to ${file} (mode 600).\n`);
        return 0;
      case "payload": {
        if (deps.stdoutIsTty) {
          deps.stderr.write(
            "The payload holds the passwords: pipe it into the provision command, never to a terminal.\n",
          );
          return 1;
        }
        const payload = toProvisionPayload(readRehearsalCredentialsFile(file));
        deps.stdout.write(`${JSON.stringify(payload)}\n`);
        return 0;
      }
      default:
        deps.stderr.write(REHEARSAL_CREDENTIALS_USAGE);
        return 2;
    }
  } catch (error: unknown) {
    if (error instanceof RehearsalCredentialsError) {
      deps.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
