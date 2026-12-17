import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createRehearsalCredentialsFile,
  readRehearsalCredentialsFile,
} from "@/lib/platform/rehearsal-credentials";
import type { RehearsalTarget } from "@/lib/platform/rehearsal-clinic-profile";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { runClinicAdmin } from "./clinic-admin";
import type { ClinicAdminDependencies } from "./clinic-admin";
import { runRehearsalCredentials } from "./rehearsal-credentials";

describe("rehearsal commands of the operator CLIs (docs/14)", () => {
  let databases: TestDatabases;
  let nextPrefix: () => string;
  let stdout: string[];
  let stderr: string[];

  function newTarget(): RehearsalTarget {
    const id = randomBytes(5).toString("hex");
    return {
      slug: `ensaio-cli-${id}`,
      verificationPrefix: nextPrefix(),
      emailDomain: `${id}.invalid`,
    };
  }

  function dependencies(target: RehearsalTarget, input: string): ClinicAdminDependencies {
    return {
      owner: databases.owner,
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
      readInput: () => Promise.resolve(input),
      rehearsalTarget: target,
    };
  }

  /** The payload the operator pipes, made by `rehearsal:credentials payload` from a new file. */
  function pipedPayload(): { readonly payload: string; readonly secrets: readonly string[] } {
    const file = join(mkdtempSync(join(tmpdir(), "rehearsal-cli-")), "ensaio.env");
    createRehearsalCredentialsFile(file);
    const written: string[] = [];
    const exitCode = runRehearsalCredentials(["payload", "--file", file], {
      stdout: { write: (text) => written.push(text) },
      stderr: { write: (text) => stderr.push(text) },
      stdoutIsTty: false,
    });
    expect(exitCode).toBe(0);
    const credentials = readRehearsalCredentialsFile(file);
    const secrets = Object.values(credentials.accounts).flatMap((account) => [
      account.password,
      account.totpSecret,
    ]);
    return { payload: written.join(""), secrets };
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    nextPrefix = await verificationPrefixPicker(databases.owner);
  });

  beforeEach(() => {
    stdout = [];
    stderr = [];
  });

  afterAll(async () => {
    await databases.end();
  });

  it("rehearsal-provision reads the piped payload and prints ids and counts, never a secret", async () => {
    const target = newTarget();
    const { payload, secrets } = pipedPayload();

    const exitCode = await runClinicAdmin(["rehearsal-provision"], dependencies(target, payload));

    expect(exitCode).toBe(0);
    const output = stdout.join("") + stderr.join("");
    expect(output).toMatch(
      new RegExp(`Rehearsal clinic ready: id=[0-9a-f-]{36} slug=${target.slug} status=ACTIVE`),
    );
    expect(output).toContain("4 accounts created, 0 updated");
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
    }

    expect(await runClinicAdmin(["rehearsal-teardown"], dependencies(target, ""))).toBe(0);
    expect(stdout.join("")).toContain(
      `Rehearsal clinic ${target.slug} is SUSPENDED; 4 accounts deactivated.`,
    );
  });

  it("rehearsal-provision refuses input that is not the payload, without echoing it", async () => {
    const target = newTarget();

    const exitCode = await runClinicAdmin(
      ["rehearsal-provision"],
      dependencies(target, "senha-secreta-colada-por-engano"),
    );

    expect(exitCode).toBe(2);
    expect(stderr.join("")).toContain("stdin");
    expect(stderr.join("")).not.toContain("senha-secreta");
  });

  it("rehearsal-teardown refuses when there is no rehearsal clinic", async () => {
    expect(await runClinicAdmin(["rehearsal-teardown"], dependencies(newTarget(), ""))).toBe(1);
    expect(stderr.join("")).toContain("no rehearsal clinic");
  });

  it("rehearsal:credentials payload refuses to print the secrets to a terminal", () => {
    const file = join(mkdtempSync(join(tmpdir(), "rehearsal-cli-")), "ensaio.env");
    createRehearsalCredentialsFile(file);

    const exitCode = runRehearsalCredentials(["payload", "--file", file], {
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
      stdoutIsTty: true,
    });

    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join("")).toContain("pipe");
  });

  it("rehearsal:credentials init creates the file and prints only its path", () => {
    const file = join(mkdtempSync(join(tmpdir(), "rehearsal-cli-")), "curadesk", "ensaio.env");

    expect(
      runRehearsalCredentials(["init", "--file", file], {
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        stdoutIsTty: true,
      }),
    ).toBe(0);
    expect(stdout.join("")).toBe(`Rehearsal credentials written to ${file} (mode 600).\n`);
    expect(
      runRehearsalCredentials(["init", "--file", file], {
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        stdoutIsTty: true,
      }),
    ).toBe(1);
    expect(stderr.join("")).toContain("already exists");
  });
});
