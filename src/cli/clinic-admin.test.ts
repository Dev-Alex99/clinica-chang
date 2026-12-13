import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDatabases, verificationPrefixPicker } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { runClinicAdmin } from "./clinic-admin";
import type { ClinicAdminDependencies } from "./clinic-admin";

function suffix(): string {
  return randomBytes(5).toString("hex");
}

let randomPrefix: () => string;

describe("clinic admin command", () => {
  let databases: TestDatabases;
  let stdout: string[];
  let stderr: string[];

  function dependencies(): ClinicAdminDependencies {
    return {
      owner: databases.owner,
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
    };
  }

  function createArgs(slug: string, prefix: string, adminEmail: string): string[] {
    return [
      "create",
      "--slug",
      slug,
      "--display-name",
      "Clínica Nova",
      "--legal-name",
      "Clínica Nova Ltda",
      "--cnpj",
      "11.444.777/0001-61",
      "--cnes",
      "1234567",
      "--prefix",
      prefix,
      "--admin-email",
      adminEmail,
      "--admin-name",
      "Administradora Nova",
    ];
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    randomPrefix = await verificationPrefixPicker(databases.owner);
  });

  beforeEach(() => {
    stdout = [];
    stderr = [];
  });

  afterAll(async () => {
    await databases.end();
  });

  it("create provisions the clinic and shows the new ADMIN's temporary password once", async () => {
    const slug = `cli-${suffix()}`;
    const prefix = randomPrefix();

    const exitCode = await runClinicAdmin(
      createArgs(slug, prefix, `admin.${suffix()}@clinica.local`),
      dependencies(),
    );

    expect(exitCode).toBe(0);
    const output = stdout.join("");
    expect(output).toMatch(
      new RegExp(`Clinic created: id=[0-9a-f-]{36} slug=${slug} prefix=${prefix}`),
    );
    expect(output).toMatch(/temporary password \(shown once\): \S{16}/);
  });

  it("create links an existing account as ADMIN with a new temporary password, and refuses a duplicate slug", async () => {
    const slug = `cli-${suffix()}`;
    const adminEmail = `admin.${suffix()}@clinica.local`;
    expect(await runClinicAdmin(createArgs(slug, randomPrefix(), adminEmail), dependencies())).toBe(
      0,
    );
    stdout = [];

    expect(
      await runClinicAdmin(
        createArgs(`cli-${suffix()}`, randomPrefix(), adminEmail),
        dependencies(),
      ),
    ).toBe(0);
    expect(stdout.join("")).toContain(
      "existing account linked; its password and second factor were reset",
    );
    expect(stdout.join("")).toMatch(/temporary password \(shown once\): \S{16}/);

    expect(await runClinicAdmin(createArgs(slug, randomPrefix(), adminEmail), dependencies())).toBe(
      1,
    );
    expect(stderr.join("")).toContain("Another clinic already uses this slug.");
  });

  it("suspend, reactivate, add-member, update-account and list act on a clinic named by its slug", async () => {
    const slug = `cli-${suffix()}`;
    await runClinicAdmin(
      createArgs(slug, randomPrefix(), `admin.${suffix()}@clinica.local`),
      dependencies(),
    );
    const memberEmail = `membro.${suffix()}@clinica.local`;

    expect(await runClinicAdmin(["suspend", "--clinic", slug], dependencies())).toBe(0);
    expect(await runClinicAdmin(["list"], dependencies())).toBe(0);
    expect(stdout.join("")).toMatch(new RegExp(`${slug}\\s+SUSPENDED`));
    expect(await runClinicAdmin(["reactivate", "--clinic", slug], dependencies())).toBe(0);
    expect(await runClinicAdmin(["reactivate", "--clinic", slug], dependencies())).toBe(0);
    expect(
      await runClinicAdmin(
        [
          "add-member",
          "--clinic",
          slug,
          "--email",
          memberEmail,
          "--name",
          "Membro Novo",
          "--role",
          "SECRETARY",
          "--role",
          "DOCTOR",
        ],
        dependencies(),
      ),
    ).toBe(0);
    expect(
      await runClinicAdmin(
        ["update-account", "--email", memberEmail, "--name", "Membro Renomeado"],
        dependencies(),
      ),
    ).toBe(0);

    const output = stdout.join("");
    expect(output).toContain(`Clinic ${slug} is now SUSPENDED.`);
    expect(output).toContain(`Clinic ${slug} is now ACTIVE.`);
    expect(output).toContain(`Clinic ${slug} was already ACTIVE; nothing changed.`);
    expect(output).toMatch(/Invitation code \(shown once\): [2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}/);
    expect(output).toContain("Account updated: name changed.");
  });

  it("update-account --new-email changes the account's e-mail and refuses one another account uses", async () => {
    const adminEmail = `admin.${suffix()}@clinica.local`;
    const otherEmail = `outra.${suffix()}@clinica.local`;
    await runClinicAdmin(createArgs(`cli-${suffix()}`, randomPrefix(), adminEmail), dependencies());
    await runClinicAdmin(createArgs(`cli-${suffix()}`, randomPrefix(), otherEmail), dependencies());
    const newEmail = `nova.${suffix()}@clinica.local`;
    stdout = [];

    expect(
      await runClinicAdmin(
        ["update-account", "--email", adminEmail, "--new-email", newEmail.toUpperCase()],
        dependencies(),
      ),
    ).toBe(0);
    expect(stdout.join("")).toContain(
      "Account updated: e-mail changed.\nEvery open session of the account was revoked.\n",
    );
    expect(stdout.join("")).not.toContain("@");

    expect(
      await runClinicAdmin(
        ["update-account", "--email", newEmail, "--new-email", otherEmail],
        dependencies(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toBe("Another account already uses the new e-mail.\n");

    stderr = [];
    expect(
      await runClinicAdmin(
        ["update-account", "--email", newEmail, "--new-email", "nao-e-email"],
        dependencies(),
      ),
    ).toBe(2);
    expect(stderr.join("")).toContain("newEmail: Invalid e-mail.");
  });

  it("rejects unknown commands, missing or invalid options with usage and exit code 2", async () => {
    expect(await runClinicAdmin(["drop-clinic"], dependencies())).toBe(2);
    expect(await runClinicAdmin(["suspend"], dependencies())).toBe(2);
    expect(
      await runClinicAdmin(
        ["add-member", "--clinic", "x", "--email", "a@b.local", "--role", "OWNER"],
        dependencies(),
      ),
    ).toBe(2);
    expect(stderr.join("")).toContain("Usage:");

    stderr = [];
    expect(
      await runClinicAdmin(createArgs(`cli-${suffix()}`, "1A", "nao-e-email"), dependencies()),
    ).toBe(2);
    expect(stderr.join("")).toContain("verificationPrefix: Verification prefix: 2 to 4 letters.");
    expect(stderr.join("")).toContain("admin.email: Invalid e-mail.");
  });

  it("speaks to the operator in one language: an invalid CNPJ is refused in English like the rest", async () => {
    const args = createArgs(`cli-${suffix()}`, "CNPJ", `cnpj-${suffix()}@clinic.local`).map(
      (value) => (value === "11.444.777/0001-61" ? "11.111.111/1111-11" : value),
    );

    expect(await runClinicAdmin(args, dependencies())).toBe(2);
    expect(stderr.join("")).toContain("cnpj: Invalid CNPJ.");
  });
});
