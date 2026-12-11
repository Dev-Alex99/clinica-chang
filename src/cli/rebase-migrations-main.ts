import { runRebaseMigrations } from "./rebase-migrations";

/** Entry point of `pnpm db:rebase-migrations <integration-branch>` (run from the repository root). */
try {
  process.exitCode = runRebaseMigrations(process.argv.slice(2), {
    cwd: process.cwd(),
    stdout: process.stdout,
    stderr: process.stderr,
  });
} catch (error: unknown) {
  process.stderr.write(
    `Rebasing migrations failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
