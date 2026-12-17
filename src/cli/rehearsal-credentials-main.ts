import { runRehearsalCredentials } from "./rehearsal-credentials";

/** `pnpm rehearsal:credentials <init|payload>`, on the operator's machine (docs/14). */
process.exitCode = runRehearsalCredentials(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdoutIsTty: process.stdout.isTTY === true,
});
