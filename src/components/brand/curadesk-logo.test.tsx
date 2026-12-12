import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CuraDeskLogo, CuraDeskMark } from "./curadesk-logo";

/** Outer ribbon of the "Abraço CD" mark, as published by curadesk-landing@fe50a21. */
const LANDING_OUTER_RIBBON =
  "M24 7C14.6112 7 7 14.6112 7 24C7 33.3888 14.6112 41 24 41V32.5C19.3056 32.5 15.5 28.6944 15.5 24C15.5 19.3056 19.3056 15.5 24 15.5H37.5C35.2 10.5 30 7 24 7Z";

function geometry(root: ParentNode) {
  return {
    paths: [...root.querySelectorAll("path")].map((path) => path.getAttribute("d")),
    circles: [...root.querySelectorAll("circle")].map((circle) =>
      ["cx", "cy", "r"].map((name) => circle.getAttribute(name)).join(" "),
    ),
  };
}

describe("CuraDesk logo", () => {
  it.each(["light", "dark", "mono"] as const)(
    "draws the %s lockup with the wordmark as outlines, named CuraDesk",
    (tone) => {
      const { container } = render(<CuraDeskLogo tone={tone} />);
      expect(screen.getByRole("img", { name: "CuraDesk" })).not.toBeNull();
      // Converted to outlines: no <text>, so the wordmark does not depend on a loaded font.
      expect(container.querySelector("text")).toBeNull();
      expect(container.querySelectorAll("path").length).toBeGreaterThanOrEqual(4);
    },
  );

  it.each(["light", "dark", "mono"] as const)(
    "draws the %s mark as the Abraço CD: two ribbons around a central dot",
    (tone) => {
      const { container } = render(<CuraDeskMark tone={tone} />);
      const { paths, circles } = geometry(container);
      expect(paths).toHaveLength(2);
      expect(paths[0]).toBe(LANDING_OUTER_RIBBON);
      expect(circles).toEqual(["24 24 4"]);
    },
  );

  it("draws the mono variants in the current text colour only, the inner ribbon faded", () => {
    const { container } = render(
      <>
        <CuraDeskLogo tone="mono" />
        <CuraDeskMark tone="mono" />
      </>,
    );
    const fills = [...container.querySelectorAll("path, circle")].map((shape) =>
      shape.getAttribute("fill"),
    );
    expect(new Set(fills)).toEqual(new Set(["currentColor"]));
    const faded = [...container.querySelectorAll("[opacity]")].map((shape) =>
      shape.getAttribute("opacity"),
    );
    expect(faded).toEqual(["0.4", "0.4"]);
  });

  it("serves the same mark as the favicon (src/app/icon.svg)", () => {
    const icon = new DOMParser().parseFromString(
      readFileSync(join(process.cwd(), "src/app/icon.svg"), "utf8"),
      "image/svg+xml",
    );
    const { container } = render(<CuraDeskMark />);
    expect(geometry(icon)).toEqual(geometry(container));
  });

  it("hides a decorative mark from assistive technology", () => {
    const { container } = render(<CuraDeskMark decorative />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
