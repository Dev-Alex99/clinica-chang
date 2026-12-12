import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND_ACCENT, BRAND_PALETTE, BRAND_SEMANTIC } from "./tokens";
import { contrastRatio } from "./contrast";

const ROOT = path.resolve(__dirname, "../../..");
const GLOBALS_CSS = readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");

/**
 * The navy/aqua colours of the retired identity, and its `brand-*` utilities. The hex must not
 * continue as a hex digit, but may be followed by `_`: a Tailwind arbitrary value such as
 * `bg-[radial-gradient(#263547_0%,…)]` writes the space between stops as `_`, which a `\b`
 * boundary would skip over.
 */
const LEGACY_IDENTITY =
  /#(263547|16212e|1b2735|1e7a84|9ed8df|c3e7ec|e6f6f8|f4fafb)(?![0-9a-f])|brand-(navy|aqua|teal)/i;

/** The `--color-*` custom properties `@theme` declares in globals.css, in source order. */
function declaredColorTokens(): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of GLOBALS_CSS.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) {
      tokens[name] = value;
    }
  }
  return tokens;
}

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

describe("CuraDesk Acolhida theme tokens", () => {
  it("declares every palette step and semantic role of the brand in globals.css", () => {
    const declared = declaredColorTokens();
    for (const [scale, steps] of Object.entries(BRAND_PALETTE)) {
      for (const [step, value] of Object.entries(steps)) {
        expect(declared[`${scale}-${step}`], `${scale}-${step}`).toBe(value);
      }
    }
    for (const [name, roles] of Object.entries(BRAND_SEMANTIC)) {
      expect(declared[`${name}-bg`]).toBe(roles.bg);
      expect(declared[`${name}-border`]).toBe(roles.border);
      expect(declared[`${name}-solid`]).toBe(roles.solid);
      expect(declared[`${name}-text`]).toBe(roles.text);
      expect(declared[`${name}-on-dark`]).toBe(roles.onDark);
      expect(declared[`${name}-dark-bg`]).toBe(roles.darkBg);
    }
    expect(declared["accent"]).toBe(BRAND_ACCENT);
  });

  it("keeps the declared token set stable", () => {
    expect(declaredColorTokens()).toMatchSnapshot();
  });

  it("keeps the jade primary apart from the success green", () => {
    expect(BRAND_SEMANTIC.success.solid).not.toBe(BRAND_PALETTE.primary[600]);
    expect(contrastRatio(BRAND_SEMANTIC.success.solid, BRAND_PALETTE.primary[600])).toBeGreaterThan(
      1,
    );
  });

  it.each([
    ["body text on white", BRAND_PALETTE.neutral[900], "#ffffff", 4.5],
    ["secondary text on the page", BRAND_PALETTE.neutral[600], BRAND_PALETTE.neutral[50], 4.5],
    ["placeholder on white", BRAND_PALETTE.neutral[500], "#ffffff", 4.5],
    ["link on white", BRAND_PALETTE.primary[700], "#ffffff", 4.5],
    ["primary button label", "#ffffff", BRAND_PALETTE.primary[600], 4.5],
    ["active item", BRAND_PALETTE.primary[800], BRAND_PALETTE.primary[50], 4.5],
    ["text on the accent", BRAND_PALETTE.neutral[950], BRAND_ACCENT, 4.5],
    ["critical badge", "#ffffff", BRAND_SEMANTIC.danger.solid, 4.5],
    ["error text", BRAND_SEMANTIC.danger.text, BRAND_SEMANTIC.danger.bg, 4.5],
    ["warning text", BRAND_SEMANTIC.warning.text, BRAND_SEMANTIC.warning.bg, 4.5],
    ["success text", BRAND_SEMANTIC.success.text, BRAND_SEMANTIC.success.bg, 4.5],
    ["info text", BRAND_SEMANTIC.info.text, BRAND_SEMANTIC.info.bg, 4.5],
    ["text on the warning solid", BRAND_PALETTE.neutral[950], BRAND_SEMANTIC.warning.solid, 4.5],
  ] as const)("meets WCAG AA for %s", (_label, foreground, background, minimum) => {
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(minimum);
  });

  it.each([
    [
      "a Tailwind arbitrary gradient",
      "bg-[radial-gradient(ellipse_at_top,#263547_0%,#16212E_72%)]",
    ],
    ["a Tailwind arbitrary background", "bg-[#263547]"],
    ["a CSS declaration", "color: #1e7a84;"],
    ["a retired brand utility", "text-brand-navy"],
  ])("recognizes the old identity in %s", (_label, source) => {
    expect(LEGACY_IDENTITY.test(source)).toBe(true);
  });

  it("does not mistake a longer hex that starts like a retired colour for it", () => {
    expect(LEGACY_IDENTITY.test("#263547aa")).toBe(false);
  });

  it("leaves no navy/aqua colour of the old identity in the platform UI", () => {
    const offenders = ["src/app", "src/components"]
      .flatMap((directory) => filesUnder(path.join(ROOT, directory)))
      .filter((file) => /\.(tsx?|css)$/.test(file))
      .filter((file) => LEGACY_IDENTITY.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});
