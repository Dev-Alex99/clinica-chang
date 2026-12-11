import { expect, type Browser, type Page } from "@playwright/test";
import { decodeBase32, totpCodeAt } from "../../src/lib/auth/mfa/totp";
import { expectNoSeriousAccessibilityViolations } from "./accessibility";

export interface StaffCredentials {
  readonly email: string;
  readonly password: string;
}

export interface SignInOptions {
  /** ADMIN accounts must set up TOTP on first login. */
  readonly enrollsMfa?: boolean;
  /** Where the login lands; most staff go to the reception, multi-clinic accounts to the picker. */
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
  if (options.enrollsMfa === true) {
    await enrollAuthenticator(page, audits);
  }
  await expect(page).toHaveURL(options.landsOn ?? /\/recepcao$/);
  if (audits) {
    await expect(page.getByRole("banner")).toBeVisible();
    await expectNoSeriousAccessibilityViolations(page, "the app header", "header");
  }
  return page;
}

/** Plays the authenticator app with the key the enrollment page shows. */
async function enrollAuthenticator(page: Page, audits: boolean): Promise<void> {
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
  await expect(page.getByRole("list", { name: "Códigos de recuperação" })).toBeVisible();
  await page
    .getByRole("checkbox", { name: "Guardei meus códigos de recuperação em local seguro." })
    .check();
  await page.getByRole("button", { name: "Continuar para o sistema" }).click();
}
