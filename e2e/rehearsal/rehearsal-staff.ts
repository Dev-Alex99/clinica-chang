import { expect, type APIResponse, type Browser, type Page } from "@playwright/test";
import { decodeBase32, TOTP_PERIOD_SECONDS, totpCodeAt } from "../../src/lib/auth/mfa/totp";
import type { RehearsalRole } from "../../src/lib/platform/rehearsal-clinic-profile";
import type { RehearsalAccountCredentials } from "../../src/lib/platform/rehearsal-credentials";
import { assertRehearsalSession } from "./rehearsal-guard";

/** Where each role lands after the login (`homePathFor`). */
const LANDING: Readonly<Record<RehearsalRole, RegExp>> = {
  SECRETARY: /\/recepcao$/,
  DOCTOR: /\/atendimento$/,
  PSYCHOLOGIST: /\/atendimento$/,
  ADMIN: /\/admin$/,
};

/** A signed-in member of the rehearsal clinic: its page and the clinic it was checked against. */
export interface RehearsalStaff {
  readonly page: Page;
  readonly clinicId: string;
  /** API call with the session's cookies; writes carry `X-Clinic-Id` of the checked clinic. */
  post(path: string, data: unknown): Promise<APIResponse>;
  get(path: string): Promise<APIResponse>;
}

async function assertRehearsalClinic(page: Page, role: RehearsalRole): Promise<string> {
  const response = await page.request.get("/api/auth/me");
  expect(response.status(), "GET /api/auth/me").toBe(200);
  return assertRehearsalSession(await response.json(), role);
}

/** TOTP steps already spent per account: the server refuses a code twice (replay guard). */
const spentSteps = new Map<string, number>();

async function freshTotpCode(account: RehearsalAccountCredentials): Promise<string> {
  for (;;) {
    const now = Math.floor(Date.now() / 1000);
    const step = Math.floor(now / TOTP_PERIOD_SECONDS);
    if (spentSteps.get(account.email) !== step) {
      spentSteps.set(account.email, step);
      return totpCodeAt(decodeBase32(account.totpSecret), now);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Signs `role` in on a fresh browser context through the login page, answering the second
 * factor with the code of its TOTP secret, then checks the clinic before anything else.
 */
export async function signInRehearsalStaff(
  browser: Browser,
  role: RehearsalRole,
  account: RehearsalAccountCredentials,
): Promise<RehearsalStaff> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const code = page.getByLabel(/Código de verificação/);
  await expect(code).toBeVisible();
  await code.fill(await freshTotpCode(account));
  await page.getByRole("button", { name: "Verificar e entrar" }).click();
  await expect(page).toHaveURL(LANDING[role]);
  const clinicId = await assertRehearsalClinic(page, role);
  return {
    page,
    clinicId,
    post: (path, data) => page.request.post(path, { headers: { "X-Clinic-Id": clinicId }, data }),
    get: (path) => page.request.get(path),
  };
}
