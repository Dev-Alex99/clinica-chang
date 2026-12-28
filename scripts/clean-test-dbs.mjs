#!/usr/bin/env node
// @ts-check
/**
 * `pnpm db:clean-test-dbs`: discovers and optionally drops orphaned per-worktree test databases
 * (`clinica_chang_<slug>_<hash>_{test,e2e_test,ddl_test}`) left behind after linked git worktrees
 * are removed.
 *
 * Defaults to dry-run. Pass `--apply` to drop orphan databases (terminating idle connections if
 * needed, and refusing databases with active connections unless `--force` is also passed).
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import {
  cleanTestDatabases,
  formatSafeTarget,
  isLocalDisposableServerUrl,
  parseCliArgs,
  parseWorktreeListPorcelain,
  readEnvFile,
  resolveServerUrl,
  toMaintenanceUrl,
} from "./clean-test-dbs-lib.mjs";

export {
  assertSafeToDrop,
  classifyDatabases,
  cleanTestDatabases,
  connectionTarget,
  formatSafeTarget,
  isLocalDisposableServerUrl,
  isWorktreeTestDatabaseName,
  parseCliArgs,
  parseWorktreeListPorcelain,
  PROTECTED_MAIN_DATABASES,
  readEnvFile,
  resolveServerUrl,
  toMaintenanceUrl,
  WORKTREE_TEST_DB_PATTERN,
  worktreeDatabaseNames,
} from "./clean-test-dbs-lib.mjs";

const USAGE = [
  "Usage: pnpm db:clean-test-dbs [--apply] [--force] [--help]",
  "",
  "Options:",
  "  --apply   Drop orphaned per-worktree test databases (default is dry-run).",
  "  --force   With --apply, also terminate active connections via DROP DATABASE ... WITH (FORCE).",
  "  --help    Show this help message.",
].join("\n");

/**
 * @param {string} cwd
 * @returns {{ worktreeRoot: string; mainWorktreeRoot: string; activeWorktrees: string[] }}
 */
function loadGitWorktrees(cwd) {
  let revParseOutput;
  try {
    revParseOutput = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch {
    throw new Error(
      "Refusing to clean test databases outside a git repository (cannot verify active worktrees).",
    );
  }

  const [worktreeRoot, commonDir] = revParseOutput.trim().split(/\r?\n/);
  if (worktreeRoot === undefined || commonDir === undefined) {
    throw new Error("Unexpected output from git rev-parse while locating worktrees.");
  }

  const porcelain = execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const activeWorktrees = parseWorktreeListPorcelain(porcelain);
  if (activeWorktrees.length === 0) {
    throw new Error("Refusing to clean test databases: git worktree list returned no worktrees.");
  }

  return { worktreeRoot, mainWorktreeRoot: path.dirname(commonDir), activeWorktrees };
}

/** @param {string} line */
function print(line) {
  process.stdout.write(`${line}\n`);
}

async function main() {
  let args;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `clean-test-dbs: ${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
    );
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    print(USAGE);
    return;
  }

  let serverUrl;
  let activeWorktrees;
  try {
    const gitState = loadGitWorktrees(process.cwd());
    activeWorktrees = gitState.activeWorktrees;
    serverUrl = resolveServerUrl({
      processEnv: process.env,
      worktreeEnvFile: readEnvFile(gitState.worktreeRoot),
      mainEnvFile: readEnvFile(gitState.mainWorktreeRoot),
    });
    if (!isLocalDisposableServerUrl(serverUrl)) {
      throw new Error(
        "Refusing to clean test databases: the server URL must be local and target a *_test or *_dev database.",
      );
    }
  } catch (error) {
    process.stderr.write(
      `clean-test-dbs: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const mode = args.apply ? (args.force ? "apply --force" : "apply") : "dry-run";
  print(`clean-test-dbs: server ${formatSafeTarget(serverUrl)} (${mode})`);

  const client = new Client({ connectionString: toMaintenanceUrl(serverUrl) });
  try {
    await client.connect();
    const result = await cleanTestDatabases({
      client,
      serverUrl,
      activeWorktrees,
      apply: args.apply,
      force: args.force,
    });

    if (result.skipped.length > 0) {
      print(`Protected / active databases skipped (${String(result.skipped.length)}):`);
      for (const entry of result.skipped) {
        print(`  - ${entry.name} (${entry.reason})`);
      }
    }

    if (result.orphans.length === 0) {
      print("clean-test-dbs: no orphan worktree test databases found.");
      return;
    }

    if (!args.apply) {
      print(
        `Orphan worktree test databases that would be dropped (${String(result.orphans.length)}):`,
      );
      for (const dbName of result.orphans) {
        print(`  - ${dbName}`);
      }
      print(
        `clean-test-dbs: dry-run complete — pass --apply to drop ${String(result.orphans.length)} orphan database(s).`,
      );
      return;
    }

    print(`Orphan worktree test databases (${String(result.orphans.length)}):`);
    let droppedCount = 0;
    let refusedCount = 0;
    for (const outcome of result.outcomes) {
      if (outcome.status === "dropped") {
        droppedCount += 1;
        const detail = outcome.forced
          ? " (forced)"
          : (outcome.terminatedIdle ?? 0) > 0
            ? ` (terminated ${String(outcome.terminatedIdle)} idle connection(s))`
            : "";
        print(`  - dropped ${outcome.database}${detail}`);
      } else if (outcome.status === "refused_active_connections") {
        refusedCount += 1;
        print(
          `  - refused ${outcome.database} (${String(outcome.activeConnections ?? 1)} active connection(s); pass --apply --force to terminate)`,
        );
      }
    }

    print(
      `clean-test-dbs: dropped ${String(droppedCount)} of ${String(result.orphans.length)} orphan database(s)` +
        (refusedCount > 0 ? ` (${String(refusedCount)} refused).` : "."),
    );
    if (refusedCount > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(
      `clean-test-dbs: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  process.stdout.on("error", (error) => {
    if ("code" in error && error.code === "EPIPE") {
      process.exit(0);
    }
    throw error;
  });
  await main();
}
