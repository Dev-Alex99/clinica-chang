import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSessionEpoch,
  notifySessionRestored,
  reportSessionExpired,
} from "@/lib/client/session-store";
import { ActiveClinicProvider } from "./active-clinic";
import { InactivityLock } from "./inactivity-lock";
import { SessionExpiredDialog } from "./session-expired-dialog";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

/** The re-login asks for the e-mail, as the login page does (spec 05, brand/02 point 1). */
function expectEmailField(): void {
  const email = screen.getByLabelText<HTMLInputElement>("E-mail");
  expect(email.type).toBe("email");
  expect(email.autocomplete).toBe("username");
  expect(document.body.textContent ?? "").not.toMatch(/usuário/i);
}

describe("re-login dialogs ask for the e-mail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      notifySessionRestored();
    });
  });

  it("SessionExpiredDialog", () => {
    act(() => {
      reportSessionExpired(getSessionEpoch());
    });
    render(<SessionExpiredDialog userId="u-1" onLeave={vi.fn()} />);

    expect(screen.getByRole("heading", { level: 2, name: "Sua sessão expirou" })).toBeTruthy();
    expectEmailField();
  });

  it("InactivityLock, once the locked session has expired on the server", async () => {
    vi.stubGlobal("fetch", async (input: string) =>
      input === "/api/auth/login"
        ? Response.json({ error: "Sessão expirada.", code: "SESSION_EXPIRED" }, { status: 401 })
        : Response.json({ ok: true }),
    );
    render(
      <ActiveClinicProvider displayName="Clínica Aurora">
        <InactivityLock
          userId="u-1"
          actorLabel="Dra. Ana · CRM-BA 1234"
          isLocked
          idleTimeoutMs={0}
        />
      </ActiveClinicProvider>,
    );

    await userEvent.setup().type(screen.getByLabelText("Senha"), "segredo-forte{Enter}");

    expect(await screen.findByLabelText("E-mail")).toBeTruthy();
    expectEmailField();
    expect(screen.getByRole("alert").textContent).toContain("Informe seu e-mail e sua senha");
  });
});
