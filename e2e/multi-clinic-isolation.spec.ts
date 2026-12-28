import { expect, test, type Page } from "./support/test";
import { z } from "zod";
import { LEGACY_CLINIC_ID } from "../src/db/clinic-id";
import { CLINIC_CHANG_QUEUE_PATIENT, DEMO_CLINIC_QUEUE_PATIENT } from "../src/db/seed-demo-queues";
import { resetStaffMfa } from "./support/reset-mfa";
import { enrollAuthenticator, openAccountMenu, signIn } from "./support/staff-session";

// Dev-only accounts created by `src/db/seed.ts` and `src/db/seed-clinics.ts` in the disposable
// E2E database: clinic A is Clínica Chang (nº 1), clinic B the demo clinic.
const CLINIC_A_NAME = "Clínica Chang";
const CLINIC_B_NAME = "Clínica Demo Ilhéus";
const CLINIC_A_SECRETARY = {
  email: "secretaria@clinicachang.local",
  password: "DevOnly!Secretary2026",
};
/** ADMIN and doctor of clinic B only. */
const CLINIC_B_USER = { email: "admin@clinicademo.local", password: "DevOnly!DemoAdmin2026" };
/** A doctor in both clinics, with one waiting patient in each. */
const MULTI_CLINIC_USER = {
  email: "multiclinica@clinicachang.local",
  password: "DevOnly!MultiClinic2026",
};

// Seeded in clinic A by `src/db/seed.ts`: Marcos Vinícius Santana's prescription, released for
// reception. Its PDF is never archived by the seed, so the page is checked up to the CPF prompt.
const CLINIC_A_DOCUMENT_ID = "42000000-0000-4000-8000-000000000001";
const CLINIC_A_DOCUMENT_TITLE = "Receituário de Uso Contínuo";
const CLINIC_A_DOCUMENT_PATIENT_INITIALS = "M. V. S.";

const shareResponseSchema = z.object({
  data: z.object({ path: z.string().startsWith("/documento/") }),
});

async function searchPatients(page: Page, term: string): Promise<void> {
  await page.getByRole("searchbox", { name: /Buscar paciente/ }).fill(term);
  // The list refreshes after a short pause; the counter reads "Buscando..." meanwhile.
  await expect(page.getByText(/registro\(s\)$/)).toBeVisible();
}

/** Picks a clinic on the picker; the session then works there and lands on the doctor's queue. */
async function chooseClinic(
  page: Page,
  clinicName: string,
  options: { readonly enrollsMfa?: boolean } = {},
): Promise<void> {
  // Waits for the page's load event: a click before its scripts run would be lost.
  await page.waitForURL(/\/selecionar-clinica$/);
  await page.getByRole("button", { name: new RegExp(`^${clinicName}`) }).click();
  if (options.enrollsMfa === true) {
    await enrollAuthenticator(page);
  }
  await expect(page).toHaveURL(/\/atendimento$/);
  await expect(page.getByTitle("Clínica ativa")).toHaveText(clinicName);
}

function waitingQueue(page: Page) {
  return page.getByRole("region", { name: "Próximos na Fila" });
}

test("a user of clinic B finds nothing of clinic A, and only a shared link opens one of its documents", async ({
  browser,
}) => {
  await resetStaffMfa([CLINIC_B_USER.email]);
  // ADMIN and DOCTOR: lands on Início (spec 05, decision D-C).
  const clinicBUser = await signIn(browser, CLINIC_B_USER, {
    enrollsMfa: true,
    landsOn: /\/atendimento$/,
  });
  await expect(clinicBUser.getByTitle("Clínica ativa")).toHaveText(CLINIC_B_NAME);

  await test.step("patient search by name and by CPF finds only clinic B's patients", async () => {
    // An ADMIN who is also a DOCTOR finds the reception's patients as "Cadastro" (09/03).
    await clinicBUser
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name: "Cadastro" })
      .click();
    await expect(clinicBUser).toHaveURL(/\/recepcao\/pacientes$/);
    const patientList = clinicBUser.getByRole("region", { name: "Cadastro de pacientes" });

    // The search works in B: its own patient is found by name.
    await searchPatients(clinicBUser, DEMO_CLINIC_QUEUE_PATIENT.fullName);
    await expect(patientList.getByText(DEMO_CLINIC_QUEUE_PATIENT.fullName).first()).toBeVisible();

    for (const term of [CLINIC_CHANG_QUEUE_PATIENT.fullName, CLINIC_CHANG_QUEUE_PATIENT.cpf]) {
      await searchPatients(clinicBUser, term);
      await expect(
        patientList.getByText("Nenhum paciente encontrado para o filtro informado."),
      ).toBeVisible();
      await expect(patientList.getByText(CLINIC_CHANG_QUEUE_PATIENT.fullName)).toHaveCount(0);
    }
  });

  await test.step("pasting the URL of a clinic A encounter shows the not-found page", async () => {
    const response = await clinicBUser.goto(
      `/atendimento/${CLINIC_CHANG_QUEUE_PATIENT.encounterId}`,
    );
    expect(response?.status()).toBe(404);
    await expect(
      clinicBUser.getByRole("heading", { level: 1, name: "Página não encontrada" }),
    ).toBeVisible();
    await expect(clinicBUser.getByText(CLINIC_CHANG_QUEUE_PATIENT.fullName)).toHaveCount(0);
  });

  await test.step("a clinic A document link shows only that document, with nothing of clinic B", async () => {
    const secretary = await signIn(browser, CLINIC_A_SECRETARY);
    const share = await secretary.request.post(`/api/v1/documents/${CLINIC_A_DOCUMENT_ID}/share`, {
      headers: { "X-Clinic-Id": LEGACY_CLINIC_ID },
      data: {},
    });
    expect(share.status()).toBe(201);
    const { path } = shareResponseSchema.parse(await share.json()).data;
    await secretary.context().close();

    // Opened in the browser where the clinic B user is signed in.
    await clinicBUser.goto(path);
    await expect(clinicBUser).toHaveTitle(`Documento Clínico — ${CLINIC_A_NAME}`);
    await expect(
      clinicBUser.getByRole("heading", { level: 1, name: CLINIC_A_DOCUMENT_TITLE }),
    ).toBeVisible();
    // The issuing clinic heads the page (spec 05, decision D-B).
    await expect(
      clinicBUser.getByRole("paragraph").filter({ hasText: new RegExp(`^${CLINIC_A_NAME}$`) }),
    ).toBeVisible();
    await expect(clinicBUser.getByText(CLINIC_B_NAME)).toHaveCount(0);

    await expect(
      clinicBUser.getByRole("definition").filter({ hasText: CLINIC_A_DOCUMENT_PATIENT_INITIALS }),
    ).toBeVisible();
    await expect(clinicBUser.getByLabel("Últimos 4 dígitos do CPF")).toBeVisible();
  });
});

test("a doctor in two clinics works in the chosen one, and a tab left in the other clinic writes nothing", async ({
  browser,
}) => {
  await resetStaffMfa([MULTI_CLINIC_USER.email]);
  const firstTab = await signIn(browser, MULTI_CLINIC_USER, { landsOn: /\/selecionar-clinica$/ });

  await test.step("choosing clinic A shows clinic A's queue", async () => {
    await chooseClinic(firstTab, CLINIC_A_NAME, { enrollsMfa: true });
    await expect(
      waitingQueue(firstTab).getByText(CLINIC_CHANG_QUEUE_PATIENT.fullName),
    ).toBeVisible();
    await expect(firstTab.getByText(DEMO_CLINIC_QUEUE_PATIENT.fullName)).toHaveCount(0);
  });

  const secondTab = await firstTab.context().newPage();
  await test.step("another tab switches the session to clinic B", async () => {
    await secondTab.goto("/atendimento");
    await (
      await openAccountMenu(secondTab)
    )
      .getByRole("link", { name: "Trocar clínica ou usar convite" })
      .click();
    await chooseClinic(secondTab, CLINIC_B_NAME);
    await expect(
      waitingQueue(secondTab).getByText(DEMO_CLINIC_QUEUE_PATIENT.fullName),
    ).toBeVisible();
    await expect(secondTab.getByText(CLINIC_CHANG_QUEUE_PATIENT.fullName)).toHaveCount(0);
  });

  await test.step("saving from the first tab is refused with the clinic-changed notice", async () => {
    await waitingQueue(firstTab)
      .getByRole("listitem")
      .filter({ hasText: CLINIC_CHANG_QUEUE_PATIENT.fullName })
      .getByRole("button", { name: "Chamar" })
      .click();
    const notice = firstTab.getByRole("dialog", { name: "A clínica ativa mudou" });
    await expect(notice).toContainText("Nada foi salvo.");

    // Reloading renders the tab in the session's clinic, B.
    await notice.getByRole("button", { name: "Recarregar página" }).click();
    await expect(firstTab.getByTitle("Clínica ativa")).toHaveText(CLINIC_B_NAME);
    await expect(
      waitingQueue(firstTab).getByText(DEMO_CLINIC_QUEUE_PATIENT.fullName),
    ).toBeVisible();
  });

  await test.step("back in clinic A, the patient was never called", async () => {
    await (
      await openAccountMenu(firstTab)
    )
      .getByRole("link", { name: "Trocar clínica ou usar convite" })
      .click();
    await chooseClinic(firstTab, CLINIC_A_NAME);
    await expect(
      waitingQueue(firstTab)
        .getByRole("listitem")
        .filter({ hasText: CLINIC_CHANG_QUEUE_PATIENT.fullName })
        .getByRole("button", { name: "Chamar" }),
    ).toBeVisible();
    await expect(
      firstTab
        .getByRole("region", { name: "Atendimento Atual" })
        .getByText(CLINIC_CHANG_QUEUE_PATIENT.fullName),
    ).toHaveCount(0);
  });
});
