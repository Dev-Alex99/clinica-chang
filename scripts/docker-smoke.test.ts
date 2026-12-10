import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "docker-smoke.mjs");

/**
 * A stand-in for the docker CLI: it keeps the images, containers, networks and volumes it was
 * asked to create in a JSON file, answers like a healthy image would, and fails (exit 1) any
 * command whose arguments contain FAKE_DOCKER_FAIL.
 */
const FAKE_DOCKER = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const statePath = process.env.FAKE_DOCKER_STATE;
const empty = { images: [], containers: [], networks: [], volumes: [], calls: [] };
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : empty;
const args = process.argv.slice(2);
const save = () => writeFileSync(statePath, JSON.stringify(state));
const drop = (list, names) => list.filter((name) => !names.includes(name));
state.calls.push(args.join(" "));
const fail = process.env.FAKE_DOCKER_FAIL;
if (fail && args.join(" ").includes(fail)) {
  save();
  process.stderr.write("fake docker failure\\n");
  process.exit(1);
}
const valueOf = (flag) => args[args.indexOf(flag) + 1];
const operands = args.filter((arg) => !arg.startsWith("-"));
const [command, sub] = args;
if (command === "build") state.images.push(valueOf("--tag"));
if (command === "image" && sub === "rm") state.images = drop(state.images, operands.slice(2));
if (command === "network" && sub === "create") state.networks.push(operands[2]);
if (command === "network" && sub === "rm") state.networks = drop(state.networks, operands.slice(2));
if (command === "volume" && sub === "create") state.volumes.push(operands[2]);
if (command === "volume" && sub === "rm") state.volumes = drop(state.volumes, operands.slice(2));
if (command === "run") state.containers.push(valueOf("--name"));
if (command === "rm") state.containers = drop(state.containers, operands.slice(1));
if (command === "inspect") process.stdout.write("true\\n");
if (command === "exec") {
  const line = args.join(" ");
  if (line.includes("/api/health")) process.stdout.write('{"status":"ok","service":"clinica-chang"}');
  if (line.includes("documents-maintenance.cjs --help")) process.stdout.write("Usage:\\n  documents-maintenance backfill-pdfs\\n");
  if (line.includes("clinic-admin.cjs create")) process.stdout.write("Clinic created: id=1 slug=smoke-clinic prefix=SMK\\n");
  if (line.includes("clinic-admin.cjs list")) process.stdout.write("1  smoke-clinic  ACTIVE\\n");
}
save();
`;

interface FakeDockerState {
  readonly images: readonly string[];
  readonly containers: readonly string[];
  readonly networks: readonly string[];
  readonly volumes: readonly string[];
  readonly calls: readonly string[];
}

let fakeBin: string;
let statePath: string;

beforeEach(() => {
  fakeBin = mkdtempSync(path.join(tmpdir(), "docker-smoke-"));
  statePath = path.join(fakeBin, "state.json");
  writeFileSync(path.join(fakeBin, "docker"), FAKE_DOCKER);
  chmodSync(path.join(fakeBin, "docker"), 0o755);
});

afterEach(() => {
  rmSync(fakeBin, { recursive: true, force: true });
});

function smoke(failOn?: string): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
    FAKE_DOCKER_STATE: statePath,
    // The fake never turns healthy when told to fail the health check: give up quickly.
    DOCKER_SMOKE_TIMEOUT_SECONDS: "2",
  };
  if (failOn !== undefined) env.FAKE_DOCKER_FAIL = failOn;
  const run = spawnSync("node", [script], { encoding: "utf8", env });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

function dockerState(): FakeDockerState {
  return JSON.parse(readFileSync(statePath, "utf8")) as FakeDockerState;
}

function expectNothingLeftBehind(): void {
  const state = dockerState();
  expect(state.containers).toEqual([]);
  expect(state.networks).toEqual([]);
  expect(state.volumes).toEqual([]);
  expect(state.images).toEqual([]);
}

describe("pnpm docker:smoke", () => {
  it("builds the image, checks the app and its operator CLIs, and removes everything it created", () => {
    const { status, output } = smoke();

    expect(output).toContain("docker smoke: passed");
    expect(status).toBe(0);
    const calls = dockerState().calls.join("\n");
    expect(calls).toContain("documents-maintenance.cjs --help");
    expect(calls).toContain("clinic-admin.cjs create");
    expect(calls).toContain("/api/health");
    expectNothingLeftBehind();
  });

  it("fails when the image lacks an operator CLI, and still removes everything it created", () => {
    const { status, output } = smoke("documents-maintenance.cjs");

    expect(status).not.toBe(0);
    expect(output).toContain("docker smoke: FAILED");
    expect(output).toContain("fake docker failure");
    expectNothingLeftBehind();
  });

  it("fails when the app never reports healthy, and still removes everything it created", () => {
    const { status, output } = smoke("/api/health");

    expect(status).not.toBe(0);
    expect(output).toContain("docker smoke: FAILED");
    expectNothingLeftBehind();
  });

  it("fails when the image does not build, leaving nothing behind", () => {
    const { status, output } = smoke("build --tag");

    expect(status).not.toBe(0);
    expect(output).toContain("docker smoke: FAILED");
    expectNothingLeftBehind();
  });
});
