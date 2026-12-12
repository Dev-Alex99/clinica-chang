import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import {
  PublicLinkStatus,
  problemFromApiError,
  type PublicLinkProblem,
} from "./public-link-status";

describe("problem a public link page shows for an API error", () => {
  it.each([
    [404, "ONBOARDING_LINK_NOT_FOUND", "invalid"],
    [410, "ONBOARDING_LINK_USED", "used"],
    [410, "ONBOARDING_LINK_EXPIRED", "expired"],
    [404, "CONSENT_TERM_NOT_FOUND", "invalid"],
    [410, "CONSENT_TERM_ALREADY_SIGNED", "signed"],
    [410, "CONSENT_TERM_EXPIRED", "expired"],
    [410, "CONSENT_TERM_BLOCKED", "blocked"],
    [410, "DOCUMENT_SHARE_UNAVAILABLE", "unavailable"],
    [429, "RATE_LIMITED", "rate-limited"],
    [500, "INTERNAL_ERROR", "failed"],
    [0, "NETWORK_ERROR", "failed"],
    [404, "SOMETHING_ELSE", "invalid"],
  ] as const)("%i %s → %s", (status, code, problem) => {
    expect(problemFromApiError(status, code)).toBe(problem);
  });
});

describe("PublicLinkStatus", () => {
  it("tells what happened and what to do, with the page's one heading", () => {
    render(<PublicLinkStatus subject="cadastro" problem="expired" />);

    const status = screen.getByRole("region", { name: "Link expirado" });
    within(status).getByRole("heading", { level: 1, name: "Link expirado" });
    within(status).getByText(/Por segurança, os links valem por tempo limitado/);
    within(status).getByText(/Peça um novo link à recepção/);
  });

  it("prefers the server's own explanation when it gives one", () => {
    const message =
      "Este termo foi bloqueado por tentativas inválidas. Solicite um novo link à clínica.";
    render(<PublicLinkStatus subject="termo" problem="blocked" message={message} />);

    screen.getByRole("heading", { level: 1, name: "Termo bloqueado" });
    screen.getByText(message);
  });

  it("offers to try again only when trying again can help", async () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <PublicLinkStatus subject="documento" problem="failed" onRetry={onRetry} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(<PublicLinkStatus subject="documento" problem="unavailable" onRetry={onRetry} />);
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).toBeNull();
  });

  it.each([
    "invalid",
    "expired",
    "used",
    "signed",
    "blocked",
    "unavailable",
    "rate-limited",
    "failed",
  ] satisfies PublicLinkProblem[])(
    "has no serious accessibility violation (%s)",
    async (problem) => {
      const { container } = render(
        <main>
          <PublicLinkStatus subject="termo" problem={problem} onRetry={vi.fn()} />
        </main>,
      );
      await expectNoSeriousAxeViolations(container);
    },
  );
});
