import { expect, test, type Browser, type Page } from "@playwright/test";
import { decodeBase32, totpCodeAt } from "../src/lib/auth/mfa/totp";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "admin.medico@clinicachang.local", password: "DevOnly!AdminDoctor2026" };
// Seeded as CONFIRMED today with Dr. Carlos Chang, so reception can check him in.
const PATIENT_NAME = "Antônio Carlos Pereira Lima";

async function signIn(
  browser: Browser,
  credentials: { email: string; password: string },
  options: { readonly enrollsMfa?: boolean } = {},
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
  await expect(page).toHaveURL(/\/recepcao$/);
  return page;
}

/** ADMIN accounts must set up TOTP on first login; play the authenticator app with the shown key. */
async function enrollAuthenticator(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/configurar-mfa$/);
  await page.getByRole("button", { name: "Configurar aplicativo autenticador" }).click();
  const key = (await page.getByLabel("Chave de configuração").textContent()) ?? "";
  const code = totpCodeAt(decodeBase32(key), Math.floor(Date.now() / 1000));
  await page.getByRole("textbox", { name: /Código de 6 dígitos/ }).fill(code);
  await page.getByRole("button", { name: "Ativar verificação em duas etapas" }).click();
  await expect(page.getByRole("list", { name: "Códigos de recuperação" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Guardei meus códigos de recuperação em local seguro." }).check();
  await page.getByRole("button", { name: "Continuar para o sistema" }).click();
}

test("reception checks a patient in and the doctor records a SOAP note and issues a prescription PDF", async ({
  browser,
}) => {
  await test.step("the secretary checks the patient in from today's agenda", async () => {
    const reception = await signIn(browser, SECRETARY);
    await reception.getByRole("tab", { name: "Agenda do Dia" }).click();
    await reception
      .getByRole("region", { name: "Grade de Dr. Carlos Chang" })
      .getByRole("button", { name: "Check-in" })
      .click();
    await expect(reception.getByRole("status").filter({ hasText: "Check-in realizado!" })).toContainText(
      PATIENT_NAME,
    );
    await reception.context().close();
  });

  const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true });

  await test.step("the doctor calls the patient and starts the encounter", async () => {
    await doctor.getByRole("link", { name: "Minha Fila" }).click();
    await doctor
      .getByRole("region", { name: "Próximos na Fila" })
      .getByRole("listitem")
      .filter({ hasText: PATIENT_NAME })
      .getByRole("button", { name: "Chamar" })
      .click();

    const current = doctor
      .getByRole("region", { name: "Atendimento Atual" })
      .getByRole("article")
      .filter({ hasText: PATIENT_NAME });
    await current.getByRole("button", { name: "Iniciar Atendimento" }).click();
    await expect(current).toContainText("Em Atendimento");
    await current.getByRole("link", { name: "Abrir Prontuário Clínico" }).click();
    await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
  });

  await test.step("the doctor writes a minimal SOAP note and saves it", async () => {
    await doctor.getByLabel("S — Subjetivo").fill("Retorno para controle pressórico, sem queixas.");
    await doctor.getByLabel("O — Objetivo").fill("PA 130x85 mmHg, FC 72 bpm.");
    await doctor.getByLabel("A — Avaliação").fill("Hipertensão arterial controlada.");
    await doctor.getByLabel("P — Plano Terapêutico").fill("Manter conduta e retorno em 30 dias.");
    await doctor.getByRole("button", { name: "Salvar Rascunho" }).click();
    await expect(doctor.getByText("Rascunho do prontuário salvo com sucesso.")).toBeVisible();
  });

  await test.step("the doctor issues a simple prescription and its PDF downloads", async () => {
    const sidePanel = doctor.getByRole("complementary", { name: "Contexto clínico, exames e documentos" });
    await sidePanel.getByRole("tab", { name: /^Documentos/ }).click();
    await sidePanel.getByRole("button", { name: "Receituário Simples" }).click();
    await sidePanel.getByRole("combobox", { name: "Buscar medicamento no catálogo" }).fill("Paracetamol");
    await doctor
      .getByRole("listbox", { name: "Buscar medicamento no catálogo" })
      .getByRole("option", { name: /^Paracetamol 500 mg \(comprimido\)/ })
      .click();
    await sidePanel.getByRole("button", { name: "+ Adicionar Medicamento" }).click();
    await expect(sidePanel.getByRole("listitem").filter({ hasText: "Paracetamol 500 mg" })).toBeVisible();
    await sidePanel.getByRole("button", { name: "Emitir Documento (PDF)" }).click();
    await expect(sidePanel.getByText("Documento emitido com sucesso e disponível em PDF.")).toBeVisible();

    const pdfLink = sidePanel.getByRole("link", { name: "Abrir PDF" });
    await expect(pdfLink).toHaveCount(1);
    const href = await pdfLink.getAttribute("href");
    if (href === null) {
      throw new Error("The issued document has no PDF link.");
    }

    // Same session cookies as the page, so this is the download the doctor gets from "Abrir PDF".
    const pdf = await doctor.request.get(href);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
