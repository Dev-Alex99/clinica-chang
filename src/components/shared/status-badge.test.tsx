import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CriticalBadge } from "./status-badge";

describe("CriticalBadge", () => {
  it('says "Crítico" in solid red with the octagon icon, never colour alone', () => {
    const { container } = render(<CriticalBadge />);
    const badge = screen.getByText("Crítico");
    expect(badge.closest("[data-status='critical']")?.className).toContain("bg-danger-solid");
    expect(container.querySelector("svg[data-icon='octagon']")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });
});
