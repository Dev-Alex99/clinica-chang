import { expect, test, type Page } from "@playwright/test";
import { openAccountMenu, signInWithRecoveryCodes } from "./support/staff-session";

// Dev-only account created by `src/db/seed-staff.ts`; no other spec signs in with it, so its MFA
// enrollment here does not disturb them. A psychologist must enroll at the first login.
const PSYCHOLOGIST = {
  email: "psicologa@clinicachang.local",
  password: "DevOnly!Psychologist2026",
};
const LANDING = /\/atendimento$/;

async function signOut(page: Page): Promise<void> {
  const menu = await openAccountMenu(page);
  await menu.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function submitPassword(page: Page): Promise<void> {
  await page.getByLabel("E-mail", { exact: true }).fill(PSYCHOLOGIST.email);
  await page.getByLabel("Senha", { exact: true }).fill(PSYCHOLOGIST.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

test("a remembered browser asks only for the password at the next login", async ({ browser }) => {
  const { page, recoveryCodes } = await signInWithRecoveryCodes(browser, PSYCHOLOGIST, {
    enrollsMfa: true,
    landsOn: LANDING,
  });
  const recoveryCode = recoveryCodes[0] ?? "";
  expect(recoveryCode).not.toBe("");

  await test.step("the login with the second factor remembers the browser", async () => {
    await signOut(page);
    await submitPassword(page);
    await page.getByRole("button", { name: "Usar um código de recuperação" }).click();
    await page.getByRole("textbox", { name: /Código de recuperação/ }).fill(recoveryCode);
    await page.getByRole("checkbox", { name: "Lembrar este dispositivo por 30 dias" }).check();
    await page.getByRole("button", { name: "Verificar e entrar" }).click();
    await expect(page).toHaveURL(LANDING);
  });

  await test.step("after logging out, the password alone signs in", async () => {
    await signOut(page);
    await submitPassword(page);
    await expect(page).toHaveURL(LANDING);
  });
});
