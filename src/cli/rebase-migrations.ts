import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MigrationRebaseError, planMigrationRebase } from "./migration-rebase-plan";
import type { MigrationFolder, MigrationFolderSnapshot } from "./migration-rebase-plan";

export interface TextSink {
  write(text: string): unknown;
}

export interface RebaseMigrationsDependencies {
  /** Repository root: the folder that holds `drizzle/`. */
  readonly cwd: string;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
}

/** Drizzle's `out` folder (drizzle.config.ts). */
const MIGRATIONS_DIR = "drizzle";

export const REBASE_MIGRATIONS_USAGE = `Usage: pnpm db:rebase-migrations <integration-branch>

Moves this branch's migrations (those <integration-branch> lacks) after the integration's
journal: same SQL under the next free numbers, journal and snapshot chain regenerated.
Run it on your branch before merging; it only rewrites files under ${MIGRATIONS_DIR}/.
`;

const GIT_MAX_BUFFER = 256 * 1024 * 1024;

function git(cwd: string, args: readonly string[]): Buffer {
  return execFileSync("git", args, {
    cwd,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function localFolder(root: string): MigrationFolder {
  return {
    read: (relativePath) => {
      const file = path.join(root, relativePath);
      return existsSync(file) ? readFileSync(file) : undefined;
    },
  };
}

function integrationFolder(cwd: string, ref: string): MigrationFolderSnapshot {
  const listing = git(cwd, [
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    ref,
    "--",
    `${MIGRATIONS_DIR}/`,
  ]).toString("utf8");
  const files = listing
    .split("\0")
    .filter((file) => file.length > 0)
    .map((file) => path.posix.relative(MIGRATIONS_DIR, file));
  const known = new Set(files);
  return {
    name: ref,
    files,
    read: (relativePath) =>
      known.has(relativePath)
        ? git(cwd, ["show", `${ref}:./${MIGRATIONS_DIR}/${relativePath}`])
        : undefined,
  };
}

function isCommit(cwd: string, ref: string): boolean {
  const run = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
    cwd,
    stdio: "ignore",
  });
  return run.status === 0;
}

/** `pnpm db:rebase-migrations <integration>`; returns the process exit code. */
export function runRebaseMigrations(
  argv: readonly string[],
  deps: RebaseMigrationsDependencies,
): number {
  const [ref, ...extra] = argv;
  if (ref === undefined || ref.startsWith("-") || extra.length > 0) {
    deps.stderr.write(REBASE_MIGRATIONS_USAGE);
    return 1;
  }
  if (!isCommit(deps.cwd, ref)) {
    deps.stderr.write(`${ref} is not a branch or commit of this repository.\n`);
    return 1;
  }
  const root = path.join(deps.cwd, MIGRATIONS_DIR);

  try {
    const plan = planMigrationRebase({
      local: localFolder(root),
      integration: integrationFolder(deps.cwd, ref),
    });
    if (plan.kind === "no-branch-migrations") {
      deps.stdout.write(`This branch has no migrations that ${ref} lacks; nothing to rebase.\n`);
      return 0;
    }
    if (plan.writes.size === 0 && plan.deletes.length === 0) {
      deps.stdout.write(
        `This branch's migrations already follow ${ref}'s journal; nothing changed.\n`,
      );
      return 0;
    }
    for (const [relativePath, content] of plan.writes) {
      const file = path.join(root, relativePath);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    for (const relativePath of plan.deletes) {
      rmSync(path.join(root, relativePath));
    }
    deps.stdout.write(`Rebased this branch's migrations onto ${ref}:\n`);
    for (const rename of plan.renames) {
      deps.stdout.write(`  ${rename.from} -> ${rename.to}\n`);
    }
    deps.stdout.write(
      `Rewrote ${plan.writes.size} and removed ${plan.deletes.length} files under ${MIGRATIONS_DIR}/. Review and commit them.\n`,
    );
    return 0;
  } catch (error: unknown) {
    if (error instanceof MigrationRebaseError) {
      deps.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
