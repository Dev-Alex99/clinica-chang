import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import {
  REHEARSAL_ACCOUNTS,
  REHEARSAL_CLINIC_NAME,
} from "../../src/lib/platform/rehearsal-clinic-profile";
import { readRehearsalCredentialsFile } from "../../src/lib/platform/rehearsal-credentials";
import { fakePatients, rehearsalRunTag, type FakePatient } from "./fake-patients";
import { REHEARSAL_NOTE } from "./markdown-report";
import { readRehearsalEnvironment } from "./rehearsal-env";
import { signInRehearsalStaff, type RehearsalStaff } from "./rehearsal-staff";

const environment = readRehearsalEnvironment();
const credentials = readRehearsalCredentialsFile(environment.credentialsFile);
const runTag = rehearsalRunTag();
const [consultPatient, psychologyPatient] = fakePatients(runTag);
const DOCTOR_NAME = REHEARSAL_ACCOUNTS.DOCTOR.fullName;
const PSYCHOLOGIST_NAME = REHEARSAL_ACCOUNTS.PSYCHOLOGIST.fullName;

const healthSchema = z.object({
  status: z.string(),
  database: z.object({ rlsEnforced: z.boolean() }),
  backup: z.object({ status: z.string(), lastSuccessAgeHours: z.number().nullable() }),
});

const paymentResponseSchema = z.object({
  data: z.object({ id: z.string().uuid(), patientId: z.string().uuid() }),
});
const dailyPaymentsSchema = z.object({
  data: z.object({ payments: z.array(z.object({ id: z.string(), patientId: z.string() })) }),
});
const auditLogsSchema = z.object({ data: z.array(z.object({ action: z.string() })) });

/** The events a clinic day must leave in the clinic's audit console. */
const EXPECTED_AUDIT_ACTIONS = [
  "TV_DEVICE_PAIRED",
  "ONBOARDING_LINK_CREATED",
  "ONBOARDING_LINK_COMPLETED",
  "ENCOUNTER_CHECK_IN",
  "ENCOUNTER_STATUS_CHANGE",
  "CLINICAL_RECORD_SIGNED",
  "DOCUMENT_CREATED",
  "PSYCHOLOGY_RECORD_SIGNED",
  "PAYMENT_RECORDED",
] as const;

function note(text: string): void {
  test.info().annotations.push({ type: REHEARSAL_NOTE, description: text });
}

/** Picks the option whose label contains `text` (a professional is listed with their title). */
async function selectOptionContaining(select: Locator, text: string): Promise<void> {
  const labels = (await select.locator("option").allTextContents()).map((label) => label.trim());
  const label = labels.find((candidate) => candidate.includes(text));
  if (label === undefined) {
    throw new Error(`No option contains "${text}".`);
  }
  await select.selectOption({ label });
}

async function checkHealth(page: Page, moment: string): Promise<void> {
  const response = await page.request.get("/api/health");
  expect(response.status(), "GET /api/health").toBe(200);
  const health = healthSchema.parse(await response.json());
  expect(health.status).toBe("ok");
  expect(health.database.rlsEnforced).toBe(true);
  const backupAccepted =
    health.backup.status === "ok" ||
    (environment.allowUnknownBackup && health.backup.status === "unknown");
  expect(backupAccepted, `backup status ${health.backup.status}`).toBe(true);
  const age = health.backup.lastSuccessAgeHours;
  note(
    `Saúde (${moment}): aplicação ok, RLS ativo, cópia de segurança ${health.backup.status}` +
      `${age === null ? "" : ` (última há ${String(age)} h)`}.`,
  );
}

/** The patient's side of the pre-cadastro link: fake data and the privacy acknowledgement. */
async function fillPreCadastro(browser: Browser, url: string, patient: FakePatient) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await expect(
    page.getByRole("heading", { level: 1, name: "Pré-cadastro do paciente" }),
  ).toBeVisible();
  await expect(page.getByRole("banner")).toContainText(REHEARSAL_CLINIC_NAME);
  await page.getByLabel("CPF (opcional)").fill(patient.cpf);
  await page.getByLabel("Data de nascimento").fill(patient.birthDate);
  await page.getByLabel("Sexo biológico").selectOption("FEMALE");
  await page.getByLabel("Não consta").check();
  await page.getByLabel("Telefone (WhatsApp)").fill(patient.phone);
  await page.getByRole("textbox", { name: "Rua", exact: true }).fill("Rua do Ensaio");
  await page.getByRole("textbox", { name: "Número", exact: true }).fill("100");
  await page.getByRole("textbox", { name: "Bairro", exact: true }).fill("Bairro de Teste");
  await page.getByRole("textbox", { name: "Cidade", exact: true }).fill("Salvador");
  await page.getByLabel("UF").selectOption("BA");
  await page.getByRole("checkbox", { name: /Li e entendi o Aviso de Privacidade/ }).check();
  await page.getByRole("button", { name: "Enviar pré-cadastro" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pré-cadastro enviado" })).toBeVisible();
  await context.close();
}

/** Reception: a pre-cadastro link for `patient`, filled on the patient's own browser. */
async function preRegister(browser: Browser, reception: Page, patient: FakePatient) {
  await reception.goto("/recepcao/pacientes");
  await reception.getByRole("button", { name: "Link de pré-cadastro" }).click();
  const dialog = reception.getByRole("dialog", { name: "Link de pré-cadastro" });
  await dialog.getByLabel("Nome do paciente").fill(patient.fullName);
  await dialog.getByRole("button", { name: "Gerar link" }).click();
  const url = await dialog.getByLabel("Link de uso único").inputValue();
  await dialog.getByRole("button", { name: "Concluir" }).click();
  await fillPreCadastro(browser, url, patient);
}

interface CheckIn {
  readonly professional: string;
  readonly specialty: string;
  readonly room: string;
}

async function checkIn(reception: Page, patient: FakePatient, target: CheckIn): Promise<void> {
  await reception.goto("/recepcao");
  await reception.getByRole("button", { name: "Check-in avulso" }).click();
  const walkIn = reception.getByRole("dialog");
  await walkIn.getByLabel("Paciente", { exact: true }).fill(patient.fullName);
  await walkIn.getByRole("button", { name: new RegExp(patient.fullName) }).click();
  await selectOptionContaining(
    walkIn.getByLabel("Profissional", { exact: true }),
    target.professional,
  );
  await walkIn
    .getByLabel("Especialidade", { exact: true })
    .selectOption({ label: target.specialty });
  await walkIn
    .getByLabel("Consultório / sala", { exact: true })
    .selectOption({ label: target.room });
  await walkIn.getByRole("button", { name: "Confirmar check-in" }).click();
  await expect(walkIn).toBeHidden();
  await expect(
    reception.getByRole("article", { name: new RegExp(patient.fullName) }),
  ).toBeVisible();
}

/** The professional calls the patient (the TV must show it), starts and opens the record. */
async function callAndStart(professional: Page, tv: Page, patient: FakePatient, room: string) {
  await professional.goto("/atendimento");
  await professional
    .getByRole("region", { name: "Próximos na Fila" })
    .getByRole("listitem")
    .filter({ hasText: patient.fullName })
    .getByRole("button", { name: "Chamar" })
    .click();
  await expect(tv.getByText(`Dirija-se ao ${room}`)).toBeVisible();
  const current = professional
    .getByRole("region", { name: "Atendimento Atual" })
    .getByRole("article")
    .filter({ hasText: patient.fullName });
  await current.getByRole("button", { name: "Iniciar atendimento" }).click();
  await current.getByRole("link", { name: /^Abrir prontuário/i }).click();
}

test("ensaio geral: um dia de clínica completo na Clínica Ensaio CuraDesk", async ({ browser }) => {
  const startedAt = new Date(Date.now() - 1000).toISOString();
  note(`Pacientes fictícios desta execução: "Paciente Ensaio 01/02 ${runTag}".`);
  let reception: RehearsalStaff;
  let tv: Page;
  let pdfCount = 0;

  await test.step("Saúde do sistema e da cópia de segurança (início)", async () => {
    const context = await browser.newContext();
    await checkHealth(await context.newPage(), "início");
    await context.close();
  });

  await test.step("Login da recepção (senha + TOTP) e verificação da clínica", async () => {
    reception = await signInRehearsalStaff(browser, "SECRETARY", credentials.accounts.SECRETARY);
  });

  await test.step("TV da sala de espera vinculada pela recepção", async () => {
    tv = await (await browser.newContext()).newPage();
    await tv.goto("/painel");
    const code = tv.locator('p[aria-live="polite"]');
    await expect(code).toHaveText(/^[A-Z0-9]{3}[ -]?[A-Z0-9]{3}$/);
    const pairingCode = (await code.textContent()) ?? "";
    await reception.page.goto("/recepcao");
    await reception.page.getByRole("button", { name: "TVs da sala de espera" }).click();
    const dialog = reception.page.getByRole("dialog", { name: "TVs da sala de espera" });
    await dialog.getByLabel("Código da TV").fill(pairingCode);
    await dialog.getByLabel("Nome da TV (opcional)").fill(`TV do ensaio ${runTag}`);
    await dialog.getByRole("button", { name: "Vincular TV" }).click();
    await expect(
      tv.getByRole("heading", { name: `Bem-vindo à ${REHEARSAL_CLINIC_NAME}` }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: /Fechar|Concluir/ })
      .first()
      .click();
  });

  await test.step("Pré-cadastro do paciente 01 pelo link, com ciência do Aviso de Privacidade", async () => {
    await preRegister(browser, reception.page, consultPatient);
  });

  await test.step("Pré-cadastro do paciente 02 pelo link", async () => {
    await preRegister(browser, reception.page, psychologyPatient);
  });

  await test.step("Check-in dos dois pacientes na recepção", async () => {
    await checkIn(reception.page, consultPatient, {
      professional: DOCTOR_NAME,
      specialty: "Clínica Geral",
      room: "Consultório 1",
    });
    await checkIn(reception.page, psychologyPatient, {
      professional: PSYCHOLOGIST_NAME,
      specialty: "Psicologia",
      room: "Consultório 3 - Psicologia",
    });
  });

  const doctor = await test.step("Login do médico (senha + TOTP)", () =>
    signInRehearsalStaff(browser, "DOCTOR", credentials.accounts.DOCTOR));

  await test.step("Médico chama o paciente 01 e a TV mostra a chamada", async () => {
    await callAndStart(doctor.page, tv, consultPatient, "Consultório 1");
    await expect(
      doctor.page.getByRole("heading", { level: 1, name: consultPatient.fullName }),
    ).toBeVisible();
  });

  await test.step("SOAP e sinais vitais, rascunho salvo", async () => {
    const page = doctor.page;
    await page.getByLabel("S — Subjetivo").fill("Paciente fictício do ensaio. Cefaleia há 3 dias.");
    await page.getByLabel("O — Objetivo").fill("BEG, corado, hidratado. Exame neurológico normal.");
    await page.getByLabel("A — Avaliação").fill("Cefaleia tensional (ensaio).");
    await page.getByLabel("P — Plano Terapêutico").fill("Analgesia, retorno se piora (ensaio).");
    await page.getByLabel("PA Sistólica (mmHg)").fill("122");
    await page.getByLabel("PA Diastólica (mmHg)").fill("78");
    await page.getByLabel("FC (bpm)").fill("72");
    await page.getByLabel("Peso (kg)").fill("70");
    await page.getByLabel("Altura (cm)").fill("170");
    const cid = page.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" });
    await cid.fill("G44.2");
    await page.getByRole("option", { name: /^CID-10 G44\.2/ }).click();
    await expect(page.getByRole("button", { name: "Remover código G44.2" })).toBeVisible();
    await page.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(page.getByText("Rascunho do prontuário salvo com sucesso.")).toBeVisible();
  });

  const sidePanel = doctor.page.getByRole("complementary", {
    name: "Contexto clínico, exames e documentos",
  });

  await test.step("Receita simples + controle especial (RCE) emitidas", async () => {
    const page = doctor.page;
    await sidePanel.getByRole("tab", { name: /^Documentos/ }).click();
    const medication = sidePanel.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
    const catalog = page.getByRole("listbox", { name: "Buscar medicamento no catálogo" });

    await medication.fill("Loratadina 10");
    await catalog
      .getByRole("option", { name: /^Loratadina 10 mg/ })
      .first()
      .click();
    await sidePanel.getByRole("textbox", { name: "Quantidade", exact: true }).fill("1 caixa");
    await sidePanel.getByLabel("Duração").selectOption("DAYS");
    await sidePanel.getByRole("spinbutton", { name: "Dias de tratamento" }).fill("5");
    await sidePanel.getByRole("button", { name: "Adicionar medicamento" }).click();

    await medication.fill("Sertralina 50");
    await catalog
      .getByRole("option", { name: /^Cloridrato de Sertralina 50 mg/ })
      .first()
      .click();
    await sidePanel.getByRole("textbox", { name: "Dose", exact: true }).fill("50 mg");
    await sidePanel
      .getByRole("textbox", { name: "Quantidade", exact: true })
      .fill("30 comprimidos");
    await sidePanel.getByRole("textbox", { name: "Frequência", exact: true }).fill("1 vez ao dia");
    await sidePanel.getByLabel("Duração").selectOption("DAYS");
    await sidePanel.getByRole("spinbutton", { name: "Dias de tratamento" }).fill("30");
    await sidePanel.getByRole("button", { name: "Adicionar medicamento" }).click();

    await expect(
      sidePanel.getByText(
        "Serão emitidas 2 receitas: Simples (1 item) · Controle Especial (1 item)",
      ),
    ).toBeVisible();
    await sidePanel.getByRole("button", { name: "Emitir documento (PDF)" }).click();
    await expect(sidePanel.getByText("2 receitas emitidas e disponíveis em PDF.")).toBeVisible();
  });

  await test.step("Pedido de exames laboratoriais emitido", async () => {
    await sidePanel.getByRole("combobox", { name: "Tipo de documento" }).selectOption({
      label: "Solicitação de Exames",
    });
    const search = sidePanel.getByRole("combobox", { name: "Buscar exame no catálogo" });
    const examCatalog = doctor.page.getByRole("listbox", { name: "Buscar exame no catálogo" });
    await search.fill("Hemograma");
    await examCatalog
      .getByRole("option", { name: /^Hemograma Completo/i })
      .first()
      .click();
    await search.fill("Glicemia");
    await examCatalog
      .getByRole("option", { name: /^Glicemia/i })
      .first()
      .click();
    await expect(sidePanel.getByRole("group", { name: "Exames solicitados (2)" })).toBeVisible();
    await sidePanel
      .getByLabel("Indicação clínica (obrigatória sem exames)")
      .fill("Rotina laboratorial (ensaio).");
    await sidePanel.getByRole("button", { name: "Emitir documento (PDF)" }).click();
    await expect(
      sidePanel.getByText(
        "Solicitação emitida e exames adicionados à aba Exames para acompanhamento.",
      ),
    ).toBeVisible();
  });

  await test.step("Download dos PDFs emitidos", async () => {
    const links = sidePanel.getByRole("link", { name: "Abrir PDF" });
    await expect(links).toHaveCount(3);
    for (const href of await links.evaluateAll((anchors) =>
      anchors.map((anchor) => anchor.getAttribute("href") ?? ""),
    )) {
      const pdf = await doctor.page.request.get(href);
      expect(pdf.status()).toBe(200);
      expect(pdf.headers()["content-type"]).toContain("application/pdf");
      expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
      pdfCount += 1;
    }
    note(`PDFs baixados e verificados (%PDF-): ${String(pdfCount)}.`);
  });

  await test.step("Médico assina e finaliza o prontuário", async () => {
    const page = doctor.page;
    const chartUrl = page.url();
    await page.getByRole("button", { name: "Assinar e finalizar…" }).click();
    const close = page.getByRole("dialog", { name: "Assinar e finalizar" });
    try {
      await expect(close).toBeVisible();
    } catch {
      // Next's route announcer is an alert too: only the workspace's own messages say why.
      const reason = (await page.locator("main").getByRole("alert").allTextContents()).join(" ");
      throw new Error(`The record could not be signed: ${reason}`);
    }
    const callNext = close.getByRole("checkbox", { name: "Chamar o próximo paciente" });
    if ((await callNext.count()) > 0 && (await callNext.isChecked())) {
      await callNext.uncheck();
    }
    await close.getByRole("button", { name: "Assinar e finalizar", exact: true }).click();
    await expect(close, "the close dialog stayed open (its message says why)").toBeHidden();
    await page.goto(chartUrl);
    await expect(page.getByText("Prontuário Assinado", { exact: true })).toBeVisible();
  });

  const psychologist = await test.step("Login da psicóloga (senha + TOTP)", () =>
    signInRehearsalStaff(browser, "PSYCHOLOGIST", credentials.accounts.PSYCHOLOGIST));

  await test.step("Psicóloga chama o paciente 02, registra a sessão e assina", async () => {
    const page = psychologist.page;
    await callAndStart(page, tv, psychologyPatient, "Consultório 3 - Psicologia");
    await page
      .getByRole("textbox", { name: /Demanda \/ queixa/ })
      .fill("Paciente fictício do ensaio: ansiedade leve.");
    await page
      .getByRole("textbox", { name: /Evolução da sessão/ })
      .fill("Sessão de ensaio, sem conteúdo clínico real.");
    const sessionUrl = page.url();
    await page.getByRole("button", { name: "Assinar e finalizar…" }).click();
    const confirm = page.getByRole("dialog", { name: "Assinar o registro da sessão?" });
    await confirm
      .getByRole("button", { name: /^(Assinar e finalizar|Assinar registro)$/ })
      .first()
      .click();
    await expect(confirm, "the sign dialog stayed open (its message says why)").toBeHidden();
    await page.goto(sessionUrl);
    await expect(page.getByText(/^Assinado em /)).toBeVisible();
  });

  const cashier = await test.step("Login do caixa/administração (senha + TOTP)", () =>
    signInRehearsalStaff(browser, "ADMIN", credentials.accounts.ADMIN));

  await test.step("Pagamento no caixa, repetido com a mesma chave (idempotência)", async () => {
    const page = cashier.page;
    await page.goto("/financeiro");
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const dialog = page.getByRole("dialog", { name: "Registrar pagamento" });
    await dialog.getByLabel("Paciente", { exact: true }).fill(consultPatient.fullName);
    await dialog
      .getByRole("list", { name: "Pacientes encontrados" })
      .getByRole("button", { name: new RegExp(consultPatient.fullName) })
      .click();
    await dialog.getByLabel("Serviço").fill("Consulta Clínica Geral (ensaio)");
    await dialog.getByLabel("Valor (R$)").fill("1,00");
    await dialog.getByRole("radio", { name: "Pix" }).check();
    const posted = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/api/v1/finance/payments"),
    );
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith("/api/v1/finance/payments"),
    );
    await dialog.getByRole("button", { name: "Confirmar pagamento" }).click();
    const firstBody: unknown = (await posted).postDataJSON();
    const first = await answered;
    expect(first.status()).toBe(201);
    const recorded = paymentResponseSchema.parse(await first.json()).data;
    await expect(dialog).toBeHidden();

    // A retry after a lost response: the same request, same idempotency key.
    const retry = await cashier.post("/api/v1/finance/payments", firstBody);
    expect(retry.status()).toBe(201);
    expect(paymentResponseSchema.parse(await retry.json()).data.id).toBe(recorded.id);

    const today = dailyPaymentsSchema.parse(
      await (await cashier.get("/api/v1/finance/payments")).json(),
    );
    const ofPatient = today.data.payments.filter(
      (payment) => payment.patientId === recorded.patientId,
    );
    expect(ofPatient).toHaveLength(1);
    note("Pagamento repetido com a mesma chave de idempotência: 1 pagamento registrado, mesmo id.");
  });

  await test.step("Console de auditoria mostra os eventos do dia", async () => {
    const page = cashier.page;
    await page.goto("/admin/auditoria");
    await expect(
      page.getByRole("table", { name: "Registro de atividades da clínica" }),
    ).toBeVisible();
    const logs = auditLogsSchema.parse(
      await (
        await cashier.get(
          `/api/v1/admin/audit-logs?from=${encodeURIComponent(startedAt)}&limit=200`,
        )
      ).json(),
    );
    const seen = new Set(logs.data.map((entry) => entry.action));
    const missing = EXPECTED_AUDIT_ACTIONS.filter((action) => !seen.has(action));
    expect(missing, `audit actions missing: ${missing.join(", ")}`).toEqual([]);
    note(
      `Auditoria: ${String(logs.data.length)} eventos desde o início; todos os esperados presentes.`,
    );
  });

  await test.step("Saúde do sistema e da cópia de segurança (fim)", async () => {
    await checkHealth(cashier.page, "fim");
  });
});
