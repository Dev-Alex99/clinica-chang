import { expect, test, type Page } from "./support/test";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { resetStaffMfa } from "./support/reset-mfa";
import { resetProductTour } from "./support/reset-product-tour";
import { openAccountMenu, signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database.
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const ADMIN_DOCTOR = {
  email: "admin.medico@clinicachang.local",
  password: "DevOnly!AdminDoctor2026",
};

const OFFER = "Conhecer o CuraDesk";
const DOCTOR_STEPS = [
  "Início, o seu dia",
  "Chamar próximo",
  "O atendimento",
  "Receita e documentos",
  "Assinar e finalizar",
  "Meus pacientes",
  "Modelos",
  "Buscar paciente",
] as const;
const SECRETARY_STEPS = [
  "Sala de espera",
  "Check-in",
  "Agenda",
  "Cadastro de pacientes",
  "Caixa",
  "TVs da sala de espera",
  "Buscar paciente",
] as const;
const ADMIN_DOCTOR_STEPS = [
  ...DOCTOR_STEPS.slice(0, -1),
  "Administração",
  "Equipe e convites",
  "Clínica",
  "Consultórios e especialidades",
  "Registro de atividades",
  "Buscar paciente",
] as const;

function offer(page: Page) {
  return page.getByRole("complementary", { name: OFFER });
}

/**
 * Walks every step with "Próximo" (a click, or Enter on the focused button), checking each title,
 * the tour's name, its progress and that "Próximo" holds the focus, and captures it.
 */
async function walkTour(
  page: Page,
  steps: readonly string[],
  capture: {
    /** `testInfo.outputPath`: where the run keeps its files. */
    readonly outputPath: (name: string) => string;
    readonly prefix: string;
  },
  advance: "click" | "enter" = "click",
): Promise<void> {
  for (const [index, title] of steps.entries()) {
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    // The tour keeps its name on every page it opens.
    await expect(dialog.getByText(`${OFFER} · ${index + 1} de ${steps.length}`)).toBeVisible();
    const primary = dialog.getByRole("button", {
      name: index < steps.length - 1 ? "Próximo" : "Concluir",
    });
    await expect(primary).toBeFocused();
    // Let the spotlight settle on its target before the capture.
    await page.waitForTimeout(400);
    await page.screenshot({
      path: capture.outputPath(`${capture.prefix}-${String(index + 1).padStart(2, "0")}.png`),
    });
    const next = (): Promise<void> =>
      advance === "enter" ? page.keyboard.press("Enter") : primary.click();
    if (index < steps.length - 1) {
      await next();
    } else {
      await finishTour(page, next);
    }
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/**
 * Reloads the page and waits until it has read the tour state, which decides whether the offer
 * shows. Not `networkidle`: Início keeps its live queue stream open, so the network never idles.
 */
async function reloadAndReadTourState(page: Page): Promise<void> {
  const read = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/product-tour") && response.request().method() === "GET",
  );
  await page.reload();
  expect((await read).ok()).toBe(true);
}

/** Runs `action` and waits until the server has recorded how the tour ended. */
async function finishTour(page: Page, action: () => Promise<void>): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/product-tour") && response.request().method() === "PUT",
  );
  await action();
  expect((await saved).ok()).toBe(true);
}

test.describe("first-run tour (spec 07, ticket 03)", () => {
  test("a doctor's first login offers the tour; completing it, skipping it and reviewing it", async ({
    browser,
  }, testInfo) => {
    await resetProductTour([DOCTOR.email]);
    await resetStaffMfa([DOCTOR.email]);
    const page = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });
    await page.setViewportSize({ width: 1440, height: 900 });

    await test.step("the offer waits beside the page, without taking the focus", async () => {
      await expect(offer(page)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath("doctor-1440-00-offer.png") });
      await expectNoSeriousAccessibilityViolations(page, "the tour offer");
    });

    await test.step("the doctor walks the whole tour at 1440 px", async () => {
      await offer(page).getByRole("button", { name: "Começar o tour" }).click();
      await expect(page.getByRole("dialog", { name: DOCTOR_STEPS[0] })).toBeVisible();
      // The card fades in: measure the contrast once it has settled.
      await page.waitForTimeout(400);
      await expectNoSeriousAccessibilityViolations(page, "a tour step", "dialog");
      await walkTour(page, DOCTOR_STEPS, {
        outputPath: (name) => testInfo.outputPath(name),
        prefix: "doctor-1440",
      });
    });

    await test.step("completed, it is not offered again", async () => {
      await reloadAndReadTourState(page);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(offer(page)).toHaveCount(0);
    });

    await test.step("Rever o tour opens it again, and a step on another page opens that page", async () => {
      await page.goto("/pacientes");
      const menu = await openAccountMenu(page);
      await menu.getByRole("button", { name: "Rever o tour" }).click();
      const first = page.getByRole("dialog", { name: DOCTOR_STEPS[0] });
      await expect(first).toBeVisible();
      await first.getByRole("button", { name: "Próximo" }).click();
      await expect(page).toHaveURL(/\/atendimento$/);
      await expect(page.getByRole("dialog", { name: "Chamar próximo" })).toBeVisible();
      await finishTour(page, () => page.keyboard.press("Escape"));
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    await test.step("the doctor walks it at 390 px, the card anchored at the bottom", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const menu = await openAccountMenu(page);
      await menu.getByRole("button", { name: "Rever o tour" }).click();
      await walkTour(page, DOCTOR_STEPS, {
        outputPath: (name) => testInfo.outputPath(name),
        prefix: "doctor-390",
      });
    });

    await test.step("skipped from the offer, it is not offered again", async () => {
      await resetProductTour([DOCTOR.email]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.reload();
      await finishTour(page, () => offer(page).getByRole("button", { name: "Pular tour" }).click());
      await expect(offer(page)).toHaveCount(0);
      await reloadAndReadTourState(page);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(offer(page)).toHaveCount(0);
    });
  });

  test("an admin who is also a doctor walks the 13 steps with Enter, across pages", async ({
    browser,
  }, testInfo) => {
    await resetProductTour([ADMIN_DOCTOR.email]);
    // An earlier spec of the run may have enrolled this account with a key this one never saw.
    await resetStaffMfa([ADMIN_DOCTOR.email]);
    const page = await signIn(browser, ADMIN_DOCTOR, {
      enrollsMfa: true,
      landsOn: /\/atendimento$/,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(offer(page).getByText(/Um passeio de 13 passos/)).toContainText(
      "Leva cerca de 2 minutos.",
    );
    await offer(page).getByRole("button", { name: "Começar o tour" }).click();
    await walkTour(
      page,
      ADMIN_DOCTOR_STEPS,
      { outputPath: (name) => testInfo.outputPath(name), prefix: "admin-doctor-1440" },
      "enter",
    );
    await page.context().close();
    // The specs after this one enroll the account again.
    await resetStaffMfa([ADMIN_DOCTOR.email]);
  });

  test("the spotlight clears the app bar on a scrolled page", async ({ browser }) => {
    await resetStaffMfa([DOCTOR.email]);
    const page = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.mouse.wheel(0, 130);
    const menu = await openAccountMenu(page);
    await menu.getByRole("button", { name: "Rever o tour" }).click();
    await page
      .getByRole("dialog", { name: DOCTOR_STEPS[0] })
      .getByRole("button", { name: "Próximo" })
      .click();
    const dialog = page.getByRole("dialog", { name: DOCTOR_STEPS[1] });
    await expect(dialog).toBeVisible();
    const target = page.locator('[data-tour="call-next"]');
    const header = page.getByRole("banner");
    // The page may glide: wait until the target rests below the bar.
    await expect
      .poll(async () => {
        const [targetBox, headerBox] = await Promise.all([
          target.boundingBox(),
          header.boundingBox(),
        ]);
        return targetBox !== null && headerBox !== null
          ? targetBox.y - (headerBox.y + headerBox.height)
          : -1;
      })
      .toBeGreaterThanOrEqual(0);
    await finishTour(page, () => page.keyboard.press("Escape"));
    await page.context().close();
  });

  test("reception walks its own tour at 1440 and 390 px", async ({ browser }, testInfo) => {
    await resetProductTour([SECRETARY.email]);
    const page = await signIn(browser, SECRETARY);
    await page.setViewportSize({ width: 1440, height: 900 });
    await offer(page).getByRole("button", { name: "Começar o tour" }).click();
    await walkTour(page, SECRETARY_STEPS, {
      outputPath: (name) => testInfo.outputPath(name),
      prefix: "secretary-1440",
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const menu = await openAccountMenu(page);
    await menu.getByRole("button", { name: "Rever o tour" }).click();
    await walkTour(page, SECRETARY_STEPS, {
      outputPath: (name) => testInfo.outputPath(name),
      prefix: "secretary-390",
    });
  });
});
