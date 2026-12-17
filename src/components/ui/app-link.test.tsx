import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppLink } from "./app-link";

const linkProps = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("next/link", () => ({
  default: function RecordingLink({
    href,
    children,
    prefetch,
    ...rest
  }: ComponentProps<"a"> & { readonly href: string; readonly prefetch?: boolean | null }) {
    linkProps.push({ href, prefetch, ...rest });
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

describe("AppLink", () => {
  it("is a Next.js link that never prefetches, with every other prop passed through", () => {
    render(
      <AppLink href="/recepcao/agenda" aria-current="page" className="nav">
        Agenda
      </AppLink>,
    );

    const link = screen.getByRole("link", { name: "Agenda" });
    expect(link.getAttribute("href")).toBe("/recepcao/agenda");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(link.className).toBe("nav");
    expect(linkProps.at(-1)).toMatchObject({ href: "/recepcao/agenda", prefetch: false });
  });
});
