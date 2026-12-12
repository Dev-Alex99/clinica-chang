import { expect, test, type Page } from "./support/test";
import { resetLoginLimit } from "./support/reset-login-limit";
import { resetStaffMfa } from "./support/reset-mfa";
import { openAccountMenu, signInWithRecoveryCodes } from "./support/staff-session";

// QA 06/09 (F15, F17): the login neither logs an error for its second-factor step nor loses the
// page that asked for it, and its `next=` never leads off the app.

const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const PSYCHOLOGIST = {
  email: "psicologa@clinicachang.local",
  password: "DevOnly!Psychologist2026",
};

test.afterAll(async () => {
  // These logins count against the per-account limit the later specs of the run also spend.
  await resetLoginLimit([SECRETARY.email, PSYCHOLOGIST.email]);
});

async function submitPassword(
  page: Page,
  credentials: { readonly email: string; readonly password: string },
): Promise<void> {
  await page.getByLabel("E-mail", { exact: true }).fill(credentials.email);
  await page.getByLabel("Senha", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

/** Every answer of the login endpoint this page received, by status. */
function recordLoginStatuses(page: Page): number[] {
  const statuses: number[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/auth/login") {
      statuses.push(response.status());
    }
  });
  return statuses;
}

test("a page opened without a session returns there after the login", async ({ page }) => {
  await page.goto("/recepcao/agenda/semana");
  await expect(page).toHaveURL(/\/login\?next=%2Frecepcao%2Fagenda%2Fsemana$/);

  await submitPassword(page, SECRETARY);

  await expect(page).toHaveURL(/\/recepcao\/agenda\/semana(\?.*)?$/);
  await expect(page.getByRole("region", { name: "Agenda da clínica" })).toBeVisible();
});

for (const outside of ["https://evil.example/recepcao", "//evil.example", "/%2F%2Fevil.example"]) {
  test(`the login ignores next=${outside} and goes home`, async ({ page }) => {
    await page.goto(`/login?next=${encodeURIComponent(outside)}`);

    await submitPassword(page, SECRETARY);

    await expect(page).toHaveURL(/^http:\/\/[^/]+\/recepcao$/);
  });
}

test.describe("the second factor", () => {
  test.beforeAll(async () => {
    await resetStaffMfa([PSYCHOLOGIST.email]);
  });

  test.afterAll(async () => {
    // Later specs of the run enroll this account at its first login.
    await resetStaffMfa([PSYCHOLOGIST.email]);
  });

  test("is a step of the login, answered without an error", async ({ browser }) => {
    const { page, recoveryCodes } = await signInWithRecoveryCodes(browser, PSYCHOLOGIST, {
      enrollsMfa: true,
      landsOn: /\/atendimento$/,
    });
    const menu = await openAccountMenu(page);
    await menu.getByRole("button", { name: "Sair", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    const statuses = recordLoginStatuses(page);

    await submitPassword(page, PSYCHOLOGIST);
    await page.getByRole("button", { name: "Usar um código de recuperação" }).click();
    await page.getByRole("textbox", { name: /Código de recuperação/ }).fill(recoveryCodes[0] ?? "");
    await page.getByRole("button", { name: "Verificar e entrar" }).click();

    await expect(page).toHaveURL(/\/atendimento$/);
    expect(statuses).toEqual([200, 200]);
  });
});
