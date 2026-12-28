import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  createRehearsalCredentialsFile,
  readRehearsalCredentialsFile,
  toProvisionPayload,
} from "../../src/lib/platform/rehearsal-credentials";
import { REHEARSAL_TARGET } from "../../src/lib/platform/rehearsal-clinic-profile";
import { resolveE2eEnvironment } from "../../src/test/e2e-environment";
import { loadTestDatabaseContext, recreateTestDatabase } from "../../src/test/test-database";
import { e2eWebServerEnv } from "../support/web-server";

/**
 * `pnpm rehearsal:local --report <file.md> [--skip-build]`: the rehearsal kit end to end against
 * a local production build (docs/14), never against a deployed server. On this worktree's
 * disposable E2E database (recreated and seeded with the demo clinics, so a real-looking clinic
 * sits next to the rehearsal one) it builds the app, provisions the rehearsal clinic with the
 * operator CLI from a throwaway credentials file, serves the build as the application role, runs
 * `pnpm rehearsal`, tears the clinic down and checks its public notice is gone.
 */

function log(message: string): void {
  process.stdout.write(`[rehearsal:local] ${message}\n`);
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(command, [...args], {
    env,
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${String(result.status)}`);
  }
}

async function waitForHealth(baseUrl: string, server: ChildProcess): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error("The local server exited before it was healthy.");
    }
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 1000));
  }
  throw new Error("The local server did not become healthy within 2 minutes.");
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: { report: { type: "string" }, "skip-build": { type: "boolean" } },
  });
  if (values.report === undefined) {
    process.stderr.write("Usage: pnpm rehearsal:local --report <file.md> [--skip-build]\n");
    return 2;
  }
  const e2e = resolveE2eEnvironment(loadTestDatabaseContext(process.cwd(), process.env));
  const port = e2e.port + 1;
  const baseUrl = `http://localhost:${String(port)}`;
  const env = { ...process.env, ...e2eWebServerEnv(e2e) };

  log("recreating and seeding this worktree's disposable E2E database");
  await recreateTestDatabase(e2e.databaseUrl);
  run("pnpm", ["exec", "tsx", "src/db/seed.ts"], env);

  if (values["skip-build"] !== true) {
    log("building the app for production (next build)");
    run("pnpm", ["exec", "next", "build", "--no-lint"], env);
  }

  const credentialsFile = join(mkdtempSync(join(tmpdir(), "curadesk-rehearsal-")), "ensaio.env");
  createRehearsalCredentialsFile(credentialsFile);
  const payload = JSON.stringify(toProvisionPayload(readRehearsalCredentialsFile(credentialsFile)));
  log(`throwaway credentials in ${credentialsFile} (mode 600, removed at the end)`);

  log("clinic-admin rehearsal-provision (secrets through stdin)");
  run("pnpm", ["exec", "tsx", "src/cli/clinic-admin-main.ts", "rehearsal-provision"], env, payload);

  log(`serving the build as the application role on ${baseUrl}`);
  const serverEnv: NodeJS.ProcessEnv = { ...env, DATABASE_URL: e2e.appDatabaseUrl };
  delete serverEnv.MIGRATION_DATABASE_URL;
  const server = spawn("pnpm", ["exec", "next", "start", "--port", String(port)], {
    env: serverEnv,
    stdio: ["ignore", "ignore", "inherit"],
    detached: true,
  });
  let rehearsalStatus = 1;
  try {
    await waitForHealth(baseUrl, server);
    log("pnpm rehearsal");
    const rehearsal = spawnSync(
      "pnpm",
      [
        "rehearsal",
        "--base-url",
        baseUrl,
        "--credentials",
        credentialsFile,
        "--report",
        resolve(values.report),
        "--allow-unknown-backup",
      ],
      { env: process.env, stdio: "inherit" },
    );
    rehearsalStatus = rehearsal.status ?? 1;

    log("clinic-admin rehearsal-teardown");
    run("pnpm", ["exec", "tsx", "src/cli/clinic-admin-main.ts", "rehearsal-teardown"], env);
    const noticeResponse = await fetch(`${baseUrl}/privacidade/${REHEARSAL_TARGET.slug}`);
    const notice = await noticeResponse.text();
    const stillPublic = notice.includes("Aviso de Privacidade para Pacientes");
    log(
      `after teardown, /privacidade/${REHEARSAL_TARGET.slug} answered ${String(noticeResponse.status)} and notice is ${stillPublic ? "STILL PUBLIC" : "gone"}`,
    );
    if (noticeResponse.status !== 404 || stillPublic) {
      throw new Error(
        `Expected 404 without privacy notice for suspended rehearsal clinic, got ${String(noticeResponse.status)}.`,
      );
    }
  } finally {
    if (server.pid !== undefined) {
      process.kill(-server.pid, "SIGTERM");
    }
    rmSync(dirname(credentialsFile), { recursive: true, force: true });
  }
  log(`rehearsal exit code ${String(rehearsalStatus)}`);
  return rehearsalStatus;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(
      `[rehearsal:local] failed: ${error instanceof Error ? error.message : "unknown error"}\n`,
    );
    process.exitCode = 1;
  },
);
