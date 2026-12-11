import { readFileSync } from "node:fs";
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
});
