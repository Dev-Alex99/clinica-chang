import { afterEach, describe, expect, it, vi } from "vitest";
import { assertProductionEnvironment } from "../../src/instrumentation-node";
import { e2eWebServerCommand, e2eWebServerEnv, type E2eWebServerTarget } from "./web-server";

const TARGET: E2eWebServerTarget = {
  databaseUrl: "postgresql://owner:secret@localhost:5432/clinica_chang_x_e2e_test",
  appDatabaseUrl:
    "postgresql://owner:secret@localhost:5432/clinica_chang_x_e2e_test?options=-c+role%3Dclinica_chang_app",
  port: 3805,
  serverLogPath: null,
};

/** The shell steps of the web server command, in order. */
function steps(command: string): readonly string[] {
  return command.split(" && ");
}

describe("e2eWebServerCommand", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serves a production build, never `next dev` (whose on-demand compiles stall requests)", () => {
    const command = e2eWebServerCommand(TARGET);
    expect(command).not.toMatch(/next dev/);
    const all = steps(command);
    const build = all.findIndex((step) => step.includes("next build"));
    const start = all.findIndex((step) => step.includes("next start --port 3805"));
    expect(build).toBeGreaterThanOrEqual(0);
    expect(start).toBe(all.length - 1);
    expect(build).toBeLessThan(start);
  });

  it("waits for a whole clinic day, then recreates and seeds the database before serving", () => {
    const all = steps(e2eWebServerCommand(TARGET));
    const at = (script: string): number => all.findIndex((step) => step.includes(script));
    expect(at("e2e/wait-for-whole-clinic-day.ts")).toBe(0);
    expect(at("e2e/prepare-database.ts")).toBeLessThan(at("src/db/seed.ts"));
    expect(at("src/db/seed.ts")).toBeLessThan(at("next start"));
  });

  it("serves as the application role and never holds the owner's URL", () => {
    const server = steps(e2eWebServerCommand(TARGET)).at(-1) ?? "";
    expect(server).toContain("env -u MIGRATION_DATABASE_URL");
    expect(server).toContain(`DATABASE_URL='${TARGET.appDatabaseUrl}'`);
  });

  it("appends the server's output to E2E_SERVER_LOG when one is given", () => {
    const quiet = steps(e2eWebServerCommand(TARGET)).at(-1) ?? "";
    expect(quiet).not.toContain(">>");
    const logged = e2eWebServerCommand({ ...TARGET, serverLogPath: "/tmp/it's.log" });
    expect(steps(logged).at(-1)).toMatch(/ >> '\/tmp\/it'\\''s\.log' 2>&1$/);
  });

  it("gives the server what production requires to start", () => {
    for (const [name, value] of Object.entries(e2eWebServerEnv(TARGET))) {
      vi.stubEnv(name, value);
    }
    vi.stubEnv("NODE_ENV", "production");
    expect(() => assertProductionEnvironment()).not.toThrow();
  });

  it("keeps the seed out of production mode, where it refuses the demo accounts", () => {
    expect(e2eWebServerEnv(TARGET)).not.toHaveProperty("NODE_ENV");
  });
});
