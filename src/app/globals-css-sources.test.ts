import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const SRC_DIR = path.resolve(__dirname, "..");
const GLOBALS_CSS = path.join(SRC_DIR, "app", "globals.css");
const TAILWIND_DIR = realpathSync(path.join(path.dirname(SRC_DIR), "node_modules", "tailwindcss"));

/** What a PostCSS plugin reports so the bundler watches a file or a whole directory. */
const dependencyMessageSchema = z.union([
  z.object({ type: z.literal("dependency"), file: z.string() }),
  z.object({ type: z.literal("dir-dependency"), dir: z.string() }),
]);

function isInside(directory: string, target: string): boolean {
  const relative = path.relative(directory, target);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

describe("globals.css Tailwind sources", () => {
  // The dev server rebuilds the stylesheet, and Fast Refresh refetches every open page, whenever
  // a file it depends on changes. Scanning the whole checkout made it depend on `.claude/` (the
  // linked worktrees of parallel agents, with their builds and logs), `docs/` and `wiki/`: the
  // main checkout's E2E server rebuilt without pause and its client navigations never finished.
  it("makes the stylesheet depend on files under src/ only", async () => {
    const css = await readFile(GLOBALS_CSS, "utf8");
    const result = await postcss([tailwindcss({ base: path.dirname(SRC_DIR) })]).process(css, {
      from: GLOBALS_CSS,
    });
    const watched = result.messages.flatMap((message) => {
      const parsed = dependencyMessageSchema.safeParse(message);
      if (!parsed.success) {
        return [];
      }
      return [parsed.data.type === "dependency" ? parsed.data.file : parsed.data.dir];
    });

    // The components still get their utilities (ForcedMfaEnrollment's `flex flex-col gap-4`).
    expect(result.css).toContain(".flex-col");
    expect(watched.some((dependency) => isInside(SRC_DIR, dependency))).toBe(true);
    // Besides src/, only the stylesheet `@import "tailwindcss"` resolves to.
    expect(
      watched.filter(
        (dependency) => !isInside(SRC_DIR, dependency) && !isInside(TAILWIND_DIR, dependency),
      ),
    ).toEqual([]);
  });
});
