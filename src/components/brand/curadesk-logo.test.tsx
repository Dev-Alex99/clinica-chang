import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CuraDeskLogo, CuraDeskMark } from "./curadesk-logo";

describe("CuraDesk logo", () => {
  it.each(["light", "dark", "mono"] as const)(
    "draws the %s lockup with the wordmark as outlines, named CuraDesk",
    (tone) => {
      const { container } = render(<CuraDeskLogo tone={tone} />);
      expect(screen.getByRole("img", { name: "CuraDesk" })).not.toBeNull();
      // Converted to outlines: no <text>, so the wordmark does not depend on a loaded font.
      expect(container.querySelector("text")).toBeNull();
      expect(container.querySelectorAll("path").length).toBeGreaterThanOrEqual(3);
    },
  );

  it("draws the mono variants in the current text colour only", () => {
    const { container } = render(
      <>
        <CuraDeskLogo tone="mono" />
        <CuraDeskMark tone="mono" />
      </>,
    );
    const fills = [...container.querySelectorAll("path")].map((path) => path.getAttribute("fill"));
    expect(new Set(fills)).toEqual(new Set(["currentColor"]));
  });

  it("hides a decorative mark from assistive technology", () => {
    const { container } = render(<CuraDeskMark decorative />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
