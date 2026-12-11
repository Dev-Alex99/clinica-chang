import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

/** Tests that change the schema; they run alone on their own database (`src/test/ddl-lane.ts`). */
const DDL_TESTS = "**/*.ddl.test.ts";

export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [
            "src/**/*.test.ts",
            "eslint-rules/**/*.test.ts",
            "scripts/**/*.test.ts",
            "e2e/**/*.test.ts",
          ],
          exclude: [...configDefaults.exclude, DDL_TESTS],
          globalSetup: ["./src/test/global-setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "ddl",
          environment: "node",
          include: [`src/${DDL_TESTS}`],
          globalSetup: ["./src/test/ddl-global-setup.ts"],
          pool: "forks",
          // One file at a time: two schema changes at once would deadlock each other too.
          poolOptions: { forks: { singleFork: true } },
        },
      },
      {
        extends: true,
        test: {
          name: "components",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./src/test/component-setup.ts"],
        },
      },
    ],
  },
});
