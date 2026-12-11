#!/usr/bin/env node
// @ts-check
/**
 * `pnpm docker:smoke`: builds the production image and proves it runs.
 *
 * 1. Builds the image from the repository's Dockerfile.
 * 2. Starts a disposable PostgreSQL on a private network, with its own volume.
 * 3. Starts the image against it with test credentials: the entrypoint applies the migrations
 *    (`docker/migrate.mjs`) and runs `docker/bootstrap.mjs`, then the server; a broken step stops
 *    the container.
 * 4. Waits for `/api/health` to answer `ok` (the restricted app role reaching the database).
 * 5. Runs the operator CLIs bundled into the image: `documents-maintenance.cjs --help` and
 *    `clinic-admin.cjs create` (then `list`) against the disposable database.
 *
 * Every container, network, volume and image tag it creates carries a name unique to this run
 * and is removed at the end, also on failure or Ctrl-C. Exits 0 only when every step passed.
 * `DOCKER_SMOKE_TIMEOUT_SECONDS` bounds each wait (default 120).
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runId = `${createHash("sha256").update(repoRoot).digest("hex").slice(0, 8)}-${String(process.pid)}`;

const names = {
  image: `clinica-chang-smoke:${runId}`,
  network: `clinica-chang-smoke-net-${runId}`,
  volume: `clinica-chang-smoke-pgdata-${runId}`,
  db: `clinica-chang-smoke-db-${runId}`,
  app: `clinica-chang-smoke-app-${runId}`,
};

const POSTGRES_IMAGE = "postgres:16-alpine";
const DB_HOST = "db";
const DB_NAME = "clinica_chang";
/** The image's superuser: it only initialises the cluster (docker/postgres/init.prod.sql). */
const DB_SUPERUSER = "clinica_chang";
/** The schema owner the image migrates as: BYPASSRLS, not a superuser (docs/09). */
const SCHEMA_OWNER = "clinica_chang_owner";
const APP_ROLE = "clinica_chang_app";
const SMOKE_CLINIC_SLUG = "smoke-clinic";

const timeoutSeconds = Number(process.env.DOCKER_SMOKE_TIMEOUT_SECONDS ?? "120");
const POLL_INTERVAL_MS = 1000;

/** Throwaway secrets: they live only as long as this run's containers. */
const secrets = {
  superuserPassword: randomBytes(16).toString("hex"),
  ownerPassword: randomBytes(16).toString("hex"),
  appPassword: randomBytes(16).toString("hex"),
  adminPassword: randomBytes(16).toString("hex"),
  psychologyKey: randomBytes(32).toString("hex"),
  mfaKey: randomBytes(32).toString("hex"),
};

/** @type {{ image: boolean; network: boolean; volume: boolean; containers: string[] }} */
const created = { image: false, network: false, volume: false, containers: [] };

/** @param {string} text */
function print(text) {
  process.stdout.write(`docker smoke: ${text}\n`);
}

class SmokeFailure extends Error {
  /**
   * @param {string} step
   * @param {string} detail
   */
  constructor(step, detail) {
    super(`${step}\n${detail}`);
    this.name = "SmokeFailure";
  }
}

/**
 * Runs `docker <args>`. With `stream`, its output goes straight to the terminal (the image build);
 * otherwise it is captured and returned.
 *
 * @param {readonly string[]} args
 * @param {{ stream?: boolean }} [options]
 * @returns {Promise<{ code: number; stdout: string; stderr: string }>}
 */
function docker(args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn("docker", [...args], {
      cwd: repoRoot,
      stdio: options.stream ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}\n` });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Runs `docker <args>` and fails the step when it exits non-zero.
 *
 * @param {string} step
 * @param {readonly string[]} args
 * @param {{ stream?: boolean }} [options]
 */
async function dockerOrFail(step, args, options = {}) {
  const result = await docker(args, options);
  if (result.code !== 0) {
    throw new SmokeFailure(step, `${result.stdout}${result.stderr}`.trim());
  }
  return result;
}

/** @param {number} milliseconds */
function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** The app container's log, for a failure report: migrate/bootstrap/server output only. */
async function appLogs() {
  const logs = await docker(["logs", "--tail", "80", names.app]);
  return `--- ${names.app} log ---\n${logs.stdout}${logs.stderr}`.trim();
}

/**
 * Polls `probe` until it returns true, failing the step after the timeout.
 *
 * @param {string} step
 * @param {() => Promise<boolean>} probe
 * @param {() => Promise<string>} describeFailure
 */
async function waitFor(step, probe, describeFailure) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    if (await probe()) return;
    if (Date.now() >= deadline) {
      throw new SmokeFailure(
        step,
        `gave up after ${String(timeoutSeconds)}s\n${await describeFailure()}`,
      );
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

/** @param {string} name */
async function isRunning(name) {
  const result = await docker(["inspect", "--format", "{{.State.Running}}", name]);
  return result.code === 0 && result.stdout.trim() === "true";
}

async function buildImage() {
  print(`building ${names.image}`);
  created.image = true;
  await dockerOrFail("build the image", ["build", "--tag", names.image, repoRoot], {
    stream: true,
  });
}

async function startDatabase() {
  print("starting a disposable PostgreSQL");
  created.network = true;
  await dockerOrFail("create the network", ["network", "create", names.network]);
  created.volume = true;
  await dockerOrFail("create the volume", ["volume", "create", names.volume]);
  created.containers.push(names.db);
  await dockerOrFail("start PostgreSQL", [
    "run",
    "--detach",
    "--name",
    names.db,
    "--network",
    names.network,
    "--network-alias",
    DB_HOST,
    "--env",
    `POSTGRES_USER=${DB_SUPERUSER}`,
    "--env",
    `POSTGRES_PASSWORD=${secrets.superuserPassword}`,
    "--env",
    `OWNER_DB_PASSWORD=${secrets.ownerPassword}`,
    "--env",
    `POSTGRES_DB=${DB_NAME}`,
    "--env",
    "TZ=UTC",
    "--env",
    "PGTZ=UTC",
    "--volume",
    `${names.volume}:/var/lib/postgresql/data`,
    "--volume",
    `${path.join(repoRoot, "docker/postgres/init.prod.sql")}:/docker-entrypoint-initdb.d/init.sql:ro`,
    POSTGRES_IMAGE,
  ]);
  // Over TCP: the init scripts run on a socket-only server, so this waits for the real one.
  await waitFor(
    "wait for PostgreSQL",
    async () =>
      (
        await docker([
          "exec",
          names.db,
          "pg_isready",
          "--host",
          "127.0.0.1",
          "--username",
          DB_SUPERUSER,
          "--dbname",
          DB_NAME,
        ])
      ).code === 0,
    async () => (await docker(["logs", "--tail", "40", names.db])).stderr,
  );
}

async function startApp() {
  print("starting the image: migrations, bootstrap, server");
  created.containers.push(names.app);
  const databaseUrl = (/** @type {string} */ user, /** @type {string} */ password) =>
    `postgresql://${user}:${password}@${DB_HOST}:5432/${DB_NAME}`;
  await dockerOrFail("start the app", [
    "run",
    "--detach",
    "--name",
    names.app,
    "--network",
    names.network,
    "--env",
    `DATABASE_URL=${databaseUrl(APP_ROLE, secrets.appPassword)}`,
    "--env",
    `APP_DB_PASSWORD=${secrets.appPassword}`,
    "--env",
    `MIGRATION_DATABASE_URL=${databaseUrl(SCHEMA_OWNER, secrets.ownerPassword)}`,
    "--env",
    `PSYCHOLOGY_ENCRYPTION_KEY=${secrets.psychologyKey}`,
    "--env",
    `MFA_ENCRYPTION_KEY=${secrets.mfaKey}`,
    "--env",
    "BOOTSTRAP_ADMIN_EMAIL=admin@smoke.invalid",
    "--env",
    "BOOTSTRAP_ADMIN_NAME=Smoke Admin",
    "--env",
    "BOOTSTRAP_ADMIN_CRM=00000-BA",
    "--env",
    `BOOTSTRAP_ADMIN_PASSWORD=${secrets.adminPassword}`,
    names.image,
  ]);

  /** @type {string} */
  let lastHealth = "";
  await waitFor(
    "wait for /api/health",
    async () => {
      if (!(await isRunning(names.app))) {
        throw new SmokeFailure("the app container stopped", await appLogs());
      }
      const health = await docker([
        "exec",
        names.app,
        "wget",
        "-qO-",
        "http://127.0.0.1:3000/api/health",
      ]);
      lastHealth = `${health.stdout}${health.stderr}`.trim();
      return health.code === 0 && /"status"\s*:\s*"ok"/.test(health.stdout);
    },
    async () => `last answer: ${lastHealth || "(none)"}\n${await appLogs()}`,
  );
  print("/api/health is ok");
}

async function runOperatorClis() {
  print("running documents-maintenance.cjs --help");
  const help = await dockerOrFail("documents-maintenance.cjs --help", [
    "exec",
    names.app,
    "node",
    "/app/docker/documents-maintenance.cjs",
    "--help",
  ]);
  if (!help.stdout.includes("Usage:")) {
    throw new SmokeFailure(
      "documents-maintenance.cjs --help",
      `no usage printed:\n${help.stdout}${help.stderr}`,
    );
  }

  // Its stdout holds the new admin's temporary password: checked here, never printed.
  print("creating a clinic with clinic-admin.cjs");
  const create = await dockerOrFail("clinic-admin.cjs create", [
    "exec",
    names.app,
    "node",
    "/app/docker/clinic-admin.cjs",
    "create",
    "--slug",
    SMOKE_CLINIC_SLUG,
    "--display-name",
    "Clínica Smoke",
    "--legal-name",
    "Clínica Smoke Ltda",
    "--cnpj",
    "11.444.777/0001-61",
    "--cnes",
    "1234567",
    "--prefix",
    "SMK",
    "--admin-email",
    "owner@smoke.invalid",
    "--admin-name",
    "Smoke Clinic Owner",
  ]);
  if (!create.stdout.includes("Clinic created:")) {
    throw new SmokeFailure("clinic-admin.cjs create", `no clinic reported:\n${create.stderr}`);
  }
  const list = await dockerOrFail("clinic-admin.cjs list", [
    "exec",
    names.app,
    "node",
    "/app/docker/clinic-admin.cjs",
    "list",
  ]);
  if (!list.stdout.includes(SMOKE_CLINIC_SLUG)) {
    throw new SmokeFailure(
      "clinic-admin.cjs list",
      `the new clinic is not listed:\n${list.stdout}${list.stderr}`,
    );
  }
}

/** Removes what this run created; returns the resources it could not remove. */
async function cleanUp() {
  /** @type {string[]} */
  const leftovers = [];
  if (created.containers.length > 0) {
    // `-v` also drops any anonymous volume the containers got.
    const removed = await docker(["rm", "--force", "--volumes", ...created.containers]);
    if (removed.code !== 0 && !/No such container/i.test(removed.stderr))
      leftovers.push(...created.containers);
  }
  /** @type {readonly [boolean, readonly string[], string][]} */
  const removals = [
    [created.network, ["network", "rm", names.network], names.network],
    [created.volume, ["volume", "rm", names.volume], names.volume],
    [created.image, ["image", "rm", names.image], names.image],
  ];
  for (const [wasCreated, args, name] of removals) {
    if (!wasCreated) continue;
    const removed = await docker(args);
    if (removed.code !== 0 && !/no such|not found/i.test(removed.stderr)) leftovers.push(name);
  }
  return leftovers;
}

let cleaning = false;

/** @param {number} exitCode */
async function finish(exitCode) {
  if (cleaning) return;
  cleaning = true;
  const leftovers = await cleanUp();
  if (leftovers.length > 0) {
    print(`could not remove: ${leftovers.join(", ")}`);
    process.exitCode = exitCode === 0 ? 1 : exitCode;
    return;
  }
  print("removed every container, network, volume and image it created");
  process.exitCode = exitCode;
}

for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM"])) {
  process.on(signal, () => {
    print(`interrupted (${signal}); cleaning up`);
    void finish(130).then(() => process.exit(process.exitCode));
  });
}

async function main() {
  try {
    await buildImage();
    await startDatabase();
    await startApp();
    await runOperatorClis();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`docker smoke: FAILED at ${detail}\n`);
    await finish(1);
    return;
  }
  await finish(0);
  if (process.exitCode === 0) print("passed");
}

await main();
