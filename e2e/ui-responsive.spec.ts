import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "./support/test";
import { z } from "zod";
import { DEMO_IDS } from "../src/db/seed-demo-ids";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { resetStaffMfa } from "./support/reset-mfa";
import { signIn, type SignInOptions, type StaffCredentials } from "./support/staff-session";

// Spec 05, ticket 17: the acceptance gate of the UI polish. Every route of each role at the
// desktop, tablet and phone widths: no sideways scroll, no serious or critical axe violation,
// an app bar of one row, and the allergy strip in sight after scrolling the workspace.

const WIDTHS = [1440, 1024, 390] as const;
type Width = (typeof WIDTHS)[number];
const VIEWPORT_HEIGHT: Readonly<Record<Width, number>> = { 1440: 900, 1024: 768, 390: 844 };
/** The bar is one 64 px row from 1024 px and a 56 px row below (spec 05, D3). */
const MAX_HEADER_HEIGHT: Readonly<Record<Width, number>> = { 1440: 64, 1024: 64, 390: 56 };

const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const PSYCHOLOGIST = {
  email: "psicologa@clinicachang.local",
  password: "DevOnly!Psychologist2026",
};
const ADMIN_DOCTOR = {
  email: "admin.medico@clinicachang.local",
  password: "DevOnly!AdminDoctor2026",
};

/** Maria Clara (allergic to dipirona) in consultation with Dr. Carlos, the ADMIN+DOCTOR. */
const ALLERGIC_ENCOUNTER = `/atendimento/${DEMO_IDS.encounters.todayMariaInProgress}`;
const ALLERGIC_PATIENT_CHART = `/pacientes/${DEMO_IDS.patients.mariaClara}/prontuario`;
/** Lucas Almeida's psychology session in progress with Dra. Beatriz. */
const PSYCHOLOGY_SESSION = `/atendimento/${DEMO_IDS.encounters.todayLucasInProgress}/psicologia`;
const PSYCHOLOGY_PATIENT_CHART = `/pacientes/${DEMO_IDS.patients.lucasAlmeida}/prontuario`;
/**
 * The same patient's chart seen by Dra. Mariana, the USG doctor: no spec of the run gives her a
 * consultation with him, so she always states a reason first. Only the medical side shows.
 */
const DOCTOR_UNRELATED_CHART = PSYCHOLOGY_PATIENT_CHART;

interface RoleTour {
  readonly role: string;
  readonly credentials: StaffCredentials;
  readonly signIn: SignInOptions;
  readonly routes: readonly string[];
  /** Account pages: full-screen, without the app bar. */
  readonly accountRoutes?: readonly string[];
  /** Runs once after the login, before the tour (an access reason the routes need). */
  readonly prepare?: (page: Page) => Promise<void>;
}

/**
 * Opens a chart without a consultation with the patient today: the doctor gives the reason once,
 * and it holds until the end of the day (spec 03, D5). The dialog is audited on the way.
 */
async function giveChartAccessReason(page: Page): Promise<void> {
  await page.goto(DOCTOR_UNRELATED_CHART);
  const dialog = page.getByRole("dialog", { name: "Motivo do acesso ao prontuário" });
  await expect(dialog).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page, "the chart access reason dialog", "dialog");
  await dialog.getByRole("radio", { name: "Continuidade do cuidado" }).check();
  await dialog.getByRole("button", { name: "Abrir prontuário" }).click();
  await expect(dialog).toBeHidden();
}

const TOURS: readonly RoleTour[] = [
  {
    role: "SECRETARY",
    credentials: SECRETARY,
    signIn: {},
    routes: [
      "/recepcao",
      "/recepcao/agenda",
      "/recepcao/agenda/semana",
      "/recepcao/agenda/lista",
      "/recepcao/pacientes",
      "/financeiro",
    ],
    accountRoutes: ["/trocar-senha", "/selecionar-clinica"],
  },
  {
    role: "DOCTOR",
    credentials: DOCTOR,
    signIn: { enrollsMfa: true, landsOn: /\/atendimento$/ },
    routes: ["/atendimento", "/pacientes", "/atendimento/modelos", DOCTOR_UNRELATED_CHART],
    prepare: giveChartAccessReason,
  },
  {
    role: "PSYCHOLOGIST",
    credentials: PSYCHOLOGIST,
    signIn: { enrollsMfa: true, landsOn: /\/atendimento$/ },
    routes: [
      "/atendimento",
      "/pacientes",
      "/atendimento/modelos",
      PSYCHOLOGY_SESSION,
      PSYCHOLOGY_PATIENT_CHART,
    ],
  },
  {
    role: "ADMIN+DOCTOR",
    credentials: ADMIN_DOCTOR,
    signIn: { enrollsMfa: true, landsOn: /\/atendimento$/ },
    routes: [
      "/atendimento",
      "/pacientes",
      ALLERGIC_ENCOUNTER,
      ALLERGIC_PATIENT_CHART,
      "/recepcao",
      "/recepcao/agenda",
      "/financeiro",
      "/admin",
      "/admin/equipe",
      "/admin/clinica",
      "/admin/consultorios",
      "/admin/auditoria",
      "/admin/privacidade",
    ],
  },
];

const PUBLIC_ROUTES = ["/login", "/painel"] as const;

async function showAt(page: Page, route: string, width: Width): Promise<void> {
  await page.setViewportSize({ width, height: VIEWPORT_HEIGHT[width] });
  await page.goto(route);
  await expect(page).toHaveURL((url) => url.pathname === route);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // Skeletons announce themselves as busy: measure once the page holds its content.
  await expect(page.locator("main [aria-busy='true']")).toHaveCount(0);
}

/** How far the document scrolls sideways (0 or less when it fits the viewport). */
async function horizontalOverflow(page: Page): Promise<number> {
  return z
    .number()
    .parse(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    );
}

async function checkStaffRoute(page: Page, route: string, width: Width): Promise<void> {
  await showAt(page, route, width);
  const where = `${route} at ${String(width)} px`;
  expect
    .soft(await horizontalOverflow(page), `horizontal overflow on ${where}`)
    .toBeLessThanOrEqual(0);
  const banner = page.getByRole("banner");
  await expect(banner, `app bar on ${where}`).toBeVisible();
  const header = await banner.boundingBox();
  expect
    .soft(header?.height ?? Infinity, `app bar height on ${where}`)
    .toBeLessThanOrEqual(MAX_HEADER_HEIGHT[width]);
  await expectNoSeriousAccessibilityViolations(page, where);
}

async function checkAccountRoute(page: Page, route: string, width: Width): Promise<void> {
  await showAt(page, route, width);
  const where = `${route} at ${String(width)} px`;
  expect
    .soft(await horizontalOverflow(page), `horizontal overflow on ${where}`)
    .toBeLessThanOrEqual(0);
  await expectNoSeriousAccessibilityViolations(page, where);
}

/** The strip stays below the app bar and inside the viewport with the page scrolled to its end. */
async function checkAllergyStripAfterScroll(page: Page, width: Width): Promise<void> {
  await showAt(page, ALLERGIC_ENCOUNTER, width);
  const strip = page.getByRole("region", { name: "Alergias do paciente" }).first();
  await expect(strip).toContainText(/dipirona/i);
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect
    .poll(() => page.evaluate(() => window.scrollY), { message: "the workspace scrolls" })
    .toBeGreaterThan(0);
  await expect(strip).toBeInViewport({ ratio: 1 });
  const stripBox = await strip.boundingBox();
  const headerBox = await page.getByRole("banner").boundingBox();
  expect(stripBox).not.toBeNull();
  expect(headerBox).not.toBeNull();
  if (stripBox !== null && headerBox !== null) {
    expect(
      stripBox.y,
      `allergy strip under the app bar at ${String(width)} px`,
    ).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
  }
}

async function tour(browser: Browser, tourOf: RoleTour): Promise<void> {
  const page = await signIn(browser, tourOf.credentials, tourOf.signIn);
  if (tourOf.prepare !== undefined) {
    await test.step("prepare", async () => {
      await tourOf.prepare?.(page);
    });
  }
  for (const width of WIDTHS) {
    for (const route of tourOf.routes) {
      await test.step(`${route} at ${String(width)} px`, async () => {
        await checkStaffRoute(page, route, width);
      });
    }
    for (const route of tourOf.accountRoutes ?? []) {
      await test.step(`${route} at ${String(width)} px`, async () => {
        await checkAccountRoute(page, route, width);
      });
    }
    if (tourOf.routes.includes(ALLERGIC_ENCOUNTER)) {
      await test.step(`allergy strip after scrolling at ${String(width)} px`, async () => {
        await checkAllergyStripAfterScroll(page, width);
      });
    }
  }
  await page.context().close();
}

test.describe("every route fits the desktop, the tablet and the phone", () => {
  test.beforeAll(async () => {
    // An earlier spec of the run may have enrolled these accounts with a key this one never saw.
    await resetStaffMfa([DOCTOR.email, PSYCHOLOGIST.email, ADMIN_DOCTOR.email]);
  });

  for (const tourOf of TOURS) {
    test(`${tourOf.role}: each route at 1440, 1024 and 390 px`, async ({ browser }) => {
      test.setTimeout(600_000);
      await tour(browser, tourOf);
    });
  }

  test("public pages at 1440, 1024 and 390 px", async ({ page }) => {
    test.setTimeout(300_000);
    for (const width of WIDTHS) {
      for (const route of PUBLIC_ROUTES) {
        await test.step(`${route} at ${String(width)} px`, async () => {
          await page.setViewportSize({ width, height: VIEWPORT_HEIGHT[width] });
          await page.goto(route);
          await expect(page).toHaveURL((url) => url.pathname === route);
          await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
          const where = `${route} at ${String(width)} px`;
          expect
            .soft(await horizontalOverflow(page), `horizontal overflow on ${where}`)
            .toBeLessThanOrEqual(0);
          await expectNoSeriousAccessibilityViolations(page, where);
        });
      }
    }
  });
});

const TINY_TEXT = /text-\[(?:10|11)px\]/;

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|css)$/.test(entry.name) ? [path] : [];
  });
}

const ratchetsSchema = z.object({ tinyText: z.record(z.string(), z.number()) });

test("no text below 12 px is left, and the tiny-text ratchet allows none", () => {
  const offenders = sourceFiles("src").filter((file) => TINY_TEXT.test(readFileSync(file, "utf8")));
  expect(offenders).toEqual([]);
  const ratchets = ratchetsSchema.parse(
    JSON.parse(readFileSync("eslint-rules/ratchets.json", "utf8")),
  );
  expect(ratchets.tinyText).toEqual({});
});
