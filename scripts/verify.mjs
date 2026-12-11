#!/usr/bin/env node
// @ts-check
/**
 * `pnpm verify`: the AGENTS.md gate (typecheck → format → lint → test → build).
 *
 * Each phase runs its `pnpm run <script>`, and its full output goes to `.verify/<phase>.log` in the directory the command ran in
 * (the worktree root under `pnpm verify`), and only a short summary is printed: phase, exit code,
 * duration, the test counts, and the first error lines of a failing phase. Stops at the first
 * failing phase and exits with its code. Under CI (`CI` set) the whole log of the failing phase
 * is printed instead of an excerpt.
 */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

/** Each phase's name (also its log file) and the package script it runs. */
const PHASES = /** @type {const} */ ([
  { name: "typecheck", script: "typecheck" },
  { name: "format", script: "format:check" },
  { name: "lint", script: "lint" },
  { name: "test", script: "test" },
  { name: "build", script: "build" },
]);
const LOG_DIR = ".verify";
const ERROR_EXCERPT_LINES = 20;

const root = process.cwd();
const logDir = path.join(root, LOG_DIR);

/** Colour and cursor escape sequences: ESC, `[`, parameters, a final letter. */
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

/** @param {string} text */
function stripAnsi(text) {
  return text.replace(ANSI_PATTERN, "");
}

/** @param {string} text */
function print(text) {
  process.stdout.write(`${text}\n`);
}

/** @param {number} milliseconds */
function formatDuration(milliseconds) {
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${String(Math.floor(seconds / 60))}m${String(Math.round(seconds % 60)).padStart(2, "0")}s`;
}

/**
 * Runs `pnpm run <script>` with stdout and stderr written to the phase log. `--silent` keeps
 * pnpm's own command echo and lifecycle banners out of the log, so it holds only the tool output.
 *
 * @param {string} script
 * @param {string} logPath
 * @returns {Promise<number>} the exit code (1 when the process was killed by a signal)
 */
function runPhase(script, logPath) {
  const fd = openSync(logPath, "w");
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["--silent", "run", script], {
      cwd: root,
      stdio: ["ignore", fd, fd],
    });
    child.on("error", (error) => {
      closeSync(fd);
      process.stderr.write(`verify: could not start ${script}: ${error.message}\n`);
      resolve(1);
    });
    child.on("close", (code) => {
      closeSync(fd);
      resolve(code ?? 1);
    });
  });
}

/**
 * The counts worth showing next to a phase: test files and tests for vitest, findings for lint
 * and typecheck.
 *
 * @param {string} phase
 * @param {readonly string[]} lines
 * @returns {string}
 */
function phaseCounts(phase, lines) {
  if (phase === "test") {
    return lines
      .map((line) => /^\s*(Test Files|Tests)\s+(.+)$/.exec(line))
      .filter((match) => match !== null)
      .map((match) => `${match[1] === "Tests" ? "tests" : "files"}: ${match[2]?.trim() ?? ""}`)
      .join(" · ");
  }
  if (phase === "typecheck") {
    const errors = lines.filter((line) => /error TS\d+/.test(line)).length;
    return errors > 0 ? `${String(errors)} type errors` : "";
  }
  if (phase === "lint") {
    return lines.find((line) => /^✖ \d+ problems?/.test(line.trim()))?.trim() ?? "";
  }
  return "";
}

/**
 * The first error lines of a failed phase: from the line before the first one that looks like an
 * error (so ESLint's file header is kept), or the tail of the log when nothing does.
 *
 * @param {readonly string[]} lines
 * @returns {readonly string[]}
 */
function errorExcerpt(lines) {
  const meaningful = lines.filter((line) => line.trim() !== "");
  const first = meaningful.findIndex((line) => /\berror\b|\bfail(ed|ure)?\b|✖|×|ERR_/i.test(line));
  if (first === -1) return meaningful.slice(-ERROR_EXCERPT_LINES);
  const start = Math.max(0, first - 1);
  return meaningful.slice(start, start + ERROR_EXCERPT_LINES);
}

async function main() {
  mkdirSync(logDir, { recursive: true });
  const started = Date.now();
  print(`verify: full logs in ${LOG_DIR}/`);

  for (const { name: phase, script } of PHASES) {
    const logPath = path.join(logDir, `${phase}.log`);
    const phaseStarted = Date.now();
    const exitCode = await runPhase(script, logPath);
    const duration = formatDuration(Date.now() - phaseStarted);
    const log = stripAnsi(readFileSync(logPath, "utf8"));
    const lines = log.split("\n");
    const counts = phaseCounts(phase, lines);
    const status = exitCode === 0 ? "ok" : `FAIL (exit ${String(exitCode)})`;
    print(
      `  ${phase.padEnd(9)}  ${status.padEnd(4)}  ${duration.padStart(7)}${counts ? `  ${counts}` : ""}`,
    );

    if (exitCode !== 0) {
      const relativeLog = path.join(LOG_DIR, `${phase}.log`);
      if (process.env.CI) {
        print(`--- ${relativeLog} ---`);
        process.stdout.write(log.endsWith("\n") ? log : `${log}\n`);
      } else {
        print(`  --- first error lines of ${relativeLog} ---`);
        for (const line of errorExcerpt(lines)) print(`  ${line}`);
      }
      print(`verify: ${phase} failed (exit ${String(exitCode)}); full log: ${relativeLog}`);
      process.exitCode = exitCode;
      return;
    }
  }

  print(`verify: all phases passed in ${formatDuration(Date.now() - started)}`);
}

await main();
