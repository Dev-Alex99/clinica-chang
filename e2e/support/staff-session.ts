import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { decodeBase32, totpCodeAt } from "../../src/lib/auth/mfa/totp";
import { expectNoSeriousAccessibilityViolations } from "./accessibility";

export interface StaffCredentials {
  readonly email: string;
  readonly password: string;
}

export interface SignInOptions {
  /** ADMIN, PSYCHOLOGIST and DOCTOR accounts must set up TOTP on first login. */
  readonly enrollsMfa?: boolean;
  /**
   * Where the login lands (spec 05, D3): reception staff on Recepção (the default), clinicians
   * on Início even when also ADMIN, multi-clinic accounts on the picker.
   */
  readonly landsOn?: RegExp;
  /** Runs axe on the login page, the MFA enrollment (when it shows) and the app header. */
  readonly auditsAccessibility?: boolean;
}

/** Signs in on a fresh browser context, so each staff member has their own cookies. */
export async function signIn(
  browser: Browser,
  credentials: StaffCredentials,
  options: SignInOptions = {},
): Promise<Page> {
  return (await signInWithRecoveryCodes(browser, credentials, options)).page;
}

/**
 * {@link signIn}, also returning the recovery codes the MFA enrollment showed (none when the
 * account did not enroll), so a later login can pass the second factor without waiting for the
 * next TOTP step.
 */
export async function signInWithRecoveryCodes(
  browser: Browser,
  credentials: StaffCredentials,
  options: SignInOptions = {},
): Promise<{ readonly page: Page; readonly recoveryCodes: readonly string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const audits = options.auditsAccessibility === true;
  await page.goto("/login");
  if (audits) {
    await expectNoSeriousAccessibilityViolations(page, "the login page");
  }
  await page.getByLabel("E-mail", { exact: true }).fill(credentials.email);
  await page.getByLabel("Senha", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const recoveryCodes = options.enrollsMfa === true ? await enrollAuthenticator(page, audits) : [];
  await expect(page).toHaveURL(options.landsOn ?? /\/recepcao$/);
  if (audits) {
    await expect(page.getByRole("banner")).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page, "the app header", "header");
  }
  return { page, recoveryCodes };
}

/** Opens the app bar's account menu, which holds Sair, Trocar clínica and the account dialogs. */
export async function openAccountMenu(page: Page): Promise<Locator> {
  await page
    .getByRole("banner")
    .getByRole("button", { name: /^Conta de / })
    .click();
  const menu = page.getByRole("region", { name: "Conta" });
  await expect(menu).toBeVisible();
  return menu;
}

/** Plays the authenticator app with the key the enrollment page shows; returns the recovery codes. */
export async function enrollAuthenticator(page: Page, audits = false): Promise<readonly string[]> {
  await expect(page).toHaveURL(/\/configurar-mfa$/);
  if (audits) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page, "the MFA enrollment");
  }
  await page.getByRole("button", { name: "Configurar aplicativo autenticador" }).click();
  const key = (await page.getByLabel("Chave de configuração").textContent()) ?? "";
  const code = totpCodeAt(decodeBase32(key), Math.floor(Date.now() / 1000));
  await page.getByRole("textbox", { name: /Código de 6 dígitos/ }).fill(code);
  await page.getByRole("button", { name: "Ativar verificação em duas etapas" }).click();
  const recoveryCodeList = page.getByRole("list", { name: "Códigos de recuperação" });
  await expect(recoveryCodeList).toBeVisible();
  const recoveryCodes = (await recoveryCodeList.getByRole("listitem").allTextContents()).map(
    (text) => text.trim(),
  );
  await page
    .getByRole("checkbox", { name: "Guardei meus códigos de recuperação em local seguro." })
    .check();
  await page.getByRole("button", { name: "Continuar para o sistema" }).click();
  return recoveryCodes;
}
