import { expect, type Browser, type Page } from "@playwright/test";
import { decodeBase32, totpCodeAt } from "../../src/lib/auth/mfa/totp";

export interface StaffCredentials {
  readonly email: string;
  readonly password: string;
}

export interface SignInOptions {
  /** ADMIN accounts must set up TOTP on first login. */
  readonly enrollsMfa?: boolean;
  /** Where the login lands; most staff go to the reception, multi-clinic accounts to the picker. */
  readonly landsOn?: RegExp;
}

/** Signs in on a fresh browser context, so each staff member has their own cookies. */
export async function signIn(
  browser: Browser,
  credentials: StaffCredentials,
  options: SignInOptions = {},
): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Usuário ou E-mail").fill(credentials.email);
  await page.getByLabel("Senha", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  if (options.enrollsMfa === true) {
    await enrollAuthenticator(page);
  }
  await expect(page).toHaveURL(options.landsOn ?? /\/recepcao$/);
  return page;
}

/** Plays the authenticator app with the key the enrollment page shows. */
async function enrollAuthenticator(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/configurar-mfa$/);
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
