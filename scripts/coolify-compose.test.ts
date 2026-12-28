import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const composeFile = path.join(repoRoot, "docker-compose.coolify.yml");

/**
 * Coolify's docker-compose build pack fetches the compose file and the build contexts only. It
 * does not copy the sources of bind mounts to the server, so Docker creates an empty directory in
 * their place (on 2026-12-11 that left PostgreSQL's init script a directory and initdb failed).
 * A bind mount whose host path is relative to the repository is either a short-syntax volume entry
 * (`- ./file:/target`) or a long-syntax `source: ./file`.
 */
function repositoryBindMounts(compose: string): string[] {
  const relativeSource = /^\s*(?:-\s*|source:\s*)["']?\.{1,2}\//;
  return compose
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .filter((line) => relativeSource.test(line))
    .map((line) => line.trim());
}

describe("docker-compose.coolify.yml", () => {
  it("bind-mounts no file of the repository, which Coolify would replace with an empty directory", () => {
    expect(repositoryBindMounts(readFileSync(composeFile, "utf8"))).toEqual([]);
  });

  it("does not pass the retired global LGPD flag env vars (moved to per-clinic settings)", () => {
    const compose = readFileSync(composeFile, "utf8");
    expect(compose).not.toMatch(/^\s*TV_SHOW_FULL_NAMES\s*:/m);
    expect(compose).not.toMatch(/^\s*VOICE_DICTATION_ENABLED\s*:/m);
  });

  it("detects both syntaxes of a relative bind mount", () => {
    const compose = [
      "    volumes:",
      "      - clinica_chang_pgdata:/var/lib/postgresql/data",
      "      - ./docker/postgres/init.prod.sql:/docker-entrypoint-initdb.d/init.sql:ro",
      "      - type: bind",
      '        source: "../shared"',
      "        target: /shared",
      "    build:",
      "      context: .",
    ].join("\n");

    expect(repositoryBindMounts(compose)).toEqual([
      "- ./docker/postgres/init.prod.sql:/docker-entrypoint-initdb.d/init.sql:ro",
      'source: "../shared"',
    ]);
  });

  it("builds the database image with the production init script baked in", () => {
    const dockerfile = readFileSync(path.join(repoRoot, "docker/postgres/Dockerfile"), "utf8");

    expect(dockerfile).toMatch(/^FROM postgres:16-alpine$/m);
    expect(dockerfile).toMatch(/^COPY init\.prod\.sql \/docker-entrypoint-initdb\.d\/init\.sql$/m);
  });

  it("configures daily orphan reconciliation in the backup service in report-only mode by default", () => {
    const compose = readFileSync(composeFile, "utf8");
    const backupDockerfile = readFileSync(path.join(repoRoot, "docker/backup.Dockerfile"), "utf8");

    expect(backupDockerfile).toContain("src/cli/documents-maintenance-main.ts");
    expect(backupDockerfile).toMatch(/apk add --no-cache.*nodejs/);
    expect(backupDockerfile).toContain("/usr/local/lib/documents-maintenance.cjs");

    expect(compose).toContain("RECONCILE_ORPHANS_APPLY: ${RECONCILE_ORPHANS_APPLY:-false}");
    expect(compose).toContain("DOCUMENT_STORAGE_DIR: /data/documents");
    expect(compose).toContain("ATTACHMENT_STORAGE_DIR: /data/attachments");
    expect(compose).toContain("- clinica_chang_attachments:/data/attachments\n");
    expect(compose).toContain("- clinica_chang_documents:/data/documents\n");
  });

  it("backup.sh passes shell syntax checks and only passes --apply when RECONCILE_ORPHANS_APPLY=true", () => {
    const backupScript = path.join(repoRoot, "docker/backup.sh");
    execFileSync("/bin/sh", ["-n", backupScript]);

    const tempDir = mkdtempSync(path.join(tmpdir(), "clinica-chang-backup-sh-"));
    try {
      const stubCli = path.join(tempDir, "stub-cli.cjs");
      writeFileSync(stubCli, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");

      const runReconcile = (applyValue?: string): string => {
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          RECONCILE_ORPHANS_CLI: stubCli,
          DATABASE_URL: "postgresql://app:pw@db:5432/clinica_chang",
          MIGRATION_DATABASE_URL: "postgresql://owner:pw@db:5432/clinica_chang",
        };
        if (applyValue === undefined) {
          delete env.RECONCILE_ORPHANS_APPLY;
        } else {
          env.RECONCILE_ORPHANS_APPLY = applyValue;
        }
        return execFileSync("/bin/sh", [backupScript, "--reconcile-only"], {
          env,
          encoding: "utf8",
        });
      };

      expect(runReconcile(undefined)).toContain('["reconcile-orphans","--all-clinics"]');
      expect(runReconcile("false")).toContain('["reconcile-orphans","--all-clinics"]');
      expect(runReconcile("yes")).toContain('["reconcile-orphans","--all-clinics"]');
      expect(runReconcile("true")).toContain('["reconcile-orphans","--all-clinics","--apply"]');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
