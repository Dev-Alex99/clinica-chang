import { expect, test, type Page } from "./support/test";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { resetProductTour } from "./support/reset-product-tour";
import { openAccountMenu, signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database.
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };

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

function offer(page: Page) {
  return page.getByRole("complementary", { name: OFFER });
}

/** Walks every step with "Próximo", checking each title and its progress, and captures it. */
async function walkTour(
  page: Page,
  steps: readonly string[],
  capture: {
    /** `testInfo.outputPath`: where the run keeps its files. */
    readonly outputPath: (name: string) => string;
    readonly prefix: string;
  },
): Promise<void> {
  for (const [index, title] of steps.entries()) {
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(`${index + 1} de ${steps.length}`, { exact: true }),
    ).toBeVisible();
    // Let the spotlight settle on its target before the capture.
    await page.waitForTimeout(400);
    await page.screenshot({
      path: capture.outputPath(`${capture.prefix}-${String(index + 1).padStart(2, "0")}.png`),
    });
    if (index < steps.length - 1) {
      await dialog.getByRole("button", { name: "Próximo" }).click();
    } else {
      await finishTour(page, () => dialog.getByRole("button", { name: "Concluir" }).click());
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
    const page = await signIn(browser, DOCTOR, { landsOn: /\/atendimento$/ });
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
