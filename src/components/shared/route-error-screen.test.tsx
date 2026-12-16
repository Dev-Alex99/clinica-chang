import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorPage from "@/app/error";
import PainelErrorPage from "@/app/painel/error";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

beforeEach(() => {
  refresh.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("screen error boundary", () => {
  it("asks the server again when the user retries, so a passing outage does not stick", async () => {
    const reset = vi.fn();
    render(<ErrorPage reset={reset} />);

    expect(screen.getByRole("heading", { name: "Algo deu errado" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("TV panel error boundary", () => {
  it("retries by itself, since nobody in the waiting room will press a button", () => {
    vi.useFakeTimers();
    const reset = vi.fn();
    render(<PainelErrorPage reset={reset} />);

    expect(screen.getByText("Tentando reconectar automaticamente…")).toBeTruthy();
    expect(reset).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
