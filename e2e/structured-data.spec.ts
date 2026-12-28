import { expect, test, type APIResponse, type Page } from "./support/test";
import { z } from "zod";
import { LEGACY_CLINIC_ID } from "../src/db/clinic-id";
import { DEMO_IDS } from "../src/db/seed-demo-ids";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { ActionCounter } from "./support/action-counter";
import { resetStaffMfa } from "./support/reset-mfa";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database (see typical-consult).
// Dra. Mariana also attends Alergologia, Pediatria and Gineco there (`seed-demo-specialties.ts`).
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const DOCTOR_NAME = "Dra. Mariana Oliveira";
// The seeded adult man the consult scenarios check in without an appointment. Every consult here
// ends with "Assinar e finalizar", which calls nobody: typical-consult, which runs next, still
// finds him free to check in and its own waiting patient in the doctor's queue.
const PATIENT_NAME = "Marcos Vinícius Santana";
const PATIENT_ID = DEMO_IDS.patients.marcosVinicius;
const CLINIC_HEADERS = { "X-Clinic-Id": LEGACY_CLINIC_ID } as const;

/**
 * Spec 04, "Métricas de éxito": the doctor records a 5-analyte blood count from the inbox in at
 * most 8 actions (open, 5 values with `Tab`, save). Typing the values does not count.
 */
const MAX_RESULT_ENTRY_ACTIONS = 8;

/** A man's blood count with an anemia: every value below the adult male reference range. */
const BLOOD_COUNT = [
  { label: "Hemoglobina", value: "10,2" },
  { label: "Hematócrito", value: "31,5" },
  { label: "Hemácias", value: "3,6" },
  { label: "VCM", value: "76" },
  { label: "HCM", value: "25,1" },
] as const;

const createdSchema = z.object({ data: z.object({ id: z.string().uuid() }) });

/** The smallest PDF the attachment signature check accepts: the lab report the patient brought. */
const LAB_REPORT_PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "latin1");

async function idOf(response: APIResponse): Promise<string> {
  const body: unknown = await response.json();
  expect(response.ok(), JSON.stringify(body)).toBe(true);
  return createdSchema.parse(body).data.id;
}

interface WalkIn {
  readonly patientName: string;
  readonly specialty: string;
  readonly room: string;
}

/** The secretary checks a patient in for Dra. Mariana without an appointment. */
async function checkIn(reception: Page, walkIn: WalkIn): Promise<void> {
  await test.step(`the secretary checks ${walkIn.patientName} in for ${walkIn.specialty}`, async () => {
    await reception.getByRole("button", { name: "Check-in avulso" }).click();
    const dialog = reception.getByRole("dialog");
    await dialog.getByLabel("Paciente", { exact: true }).fill(walkIn.patientName);
    await dialog.getByRole("button", { name: new RegExp(walkIn.patientName) }).click();
    await dialog.getByLabel("Profissional", { exact: true }).selectOption({ label: DOCTOR_NAME });
    await dialog
      .getByLabel("Especialidade", { exact: true })
      .selectOption({ label: walkIn.specialty });
    await dialog
      .getByLabel("Consultório / sala", { exact: true })
      .selectOption({ label: walkIn.room });
    await dialog.getByLabel("Prioridade", { exact: true }).selectOption({ label: "Normal" });
    await dialog.getByRole("button", { name: "Confirmar check-in" }).click();
    await expect(dialog).toBeHidden();
  });
}

/** From the doctor's home: "Chamar", "Iniciar Atendimento" and "Abrir Prontuário Clínico". */
async function openConsult(doctor: Page, patientName: string): Promise<void> {
  await test.step(`the doctor calls ${patientName} and opens the chart`, async () => {
    await doctor.goto("/atendimento");
    const waiting = doctor
      .getByRole("region", { name: "Próximos na Fila" })
      .getByRole("listitem")
      .filter({ hasText: patientName });
    await waiting.getByRole("button", { name: "Chamar" }).click();
    const current = doctor
      .getByRole("region", { name: "Atendimento Atual" })
      .getByRole("article")
      .filter({ hasText: patientName });
    await current.getByRole("button", { name: "Iniciar Atendimento" }).click();
    await current.getByRole("link", { name: "Abrir Prontuário Clínico" }).click();
    await expect(doctor.getByRole("heading", { level: 1, name: patientName })).toBeVisible();
  });
}

/** "Assinar e finalizar": signs and finishes without calling the next patient. */
async function signAndFinish(doctor: Page, subjective: string): Promise<void> {
  await test.step("the doctor signs and finishes the consult without calling anyone", async () => {
    await doctor.getByLabel("S — Subjetivo").fill(subjective);
    await doctor.getByRole("button", { name: "Assinar e finalizar…" }).click();
    const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
    await close.getByRole("checkbox", { name: "Chamar o próximo paciente" }).uncheck();
    await close.getByRole("button", { name: "Assinar e finalizar" }).click();
    await expect(
      doctor.getByText("Prontuário assinado e atendimento finalizado com sucesso."),
    ).toBeVisible();
  });
}

function report(actions: ActionCounter, scenario: string): void {
  process.stdout.write(
    `${scenario}: ${actions.count} doctor actions, ${actions.clicks} clicks (typing excluded).\n${actions.log
      .map((entry, index) => `  ${index + 1}. ${entry}`)
      .join("\n")}\n`,
  );
  test.info().annotations.push({ type: "action-count", description: String(actions.count) });
}

test.beforeEach(async () => {
  await resetStaffMfa([DOCTOR.email]);
});

/**
 * Spec 04, costura 6: a received blood count's values are typed from the doctor's inbox, the
 * result reads "Valores alterados", and the consult that follows shows the point flagged in
 * "Evolução". The result table and "Evolução" pass axe without a serious or critical violation.
 */
test("the doctor records a received blood count from the inbox and the next consult shows it in Evolução", async ({
  browser,
}) => {
  const reception = await signIn(browser, SECRETARY);
  // The patient returns with his lab report.
  await checkIn(reception, {
    patientName: PATIENT_NAME,
    specialty: "Clínica Geral",
    room: "Consultório 2",
  });
  const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });

  await test.step("the doctor's hemograma order receives its PDF, registered by the reception", async () => {
    // Set up through the API: the order of an earlier consult and the lab report's PDF (only a
    // doctor uploads files); the reception registers the result's arrival, as it does every day.
    const examOrderId = await idOf(
      await doctor.request.post("/api/v1/exam-orders", {
        headers: CLINIC_HEADERS,
        data: {
          patientId: PATIENT_ID,
          examName: "Hemograma Completo",
          clinicalIndication: "Astenia.",
        },
      }),
    );
    const attachmentId = await idOf(
      await doctor.request.post("/api/v1/attachments", {
        headers: CLINIC_HEADERS,
        multipart: {
          patientId: PATIENT_ID,
          category: "EXTERNAL_EXAM",
          file: { name: "hemograma.pdf", mimeType: "application/pdf", buffer: LAB_REPORT_PDF },
        },
      }),
    );
    const attached = await reception.request.patch(`/api/v1/exam-orders/${examOrderId}`, {
      headers: CLINIC_HEADERS,
      data: { resultAttachmentId: attachmentId },
    });
    expect(attached.status(), await attached.text()).toBe(200);
    await reception.context().close();
  });

  const actions = new ActionCounter();

  await test.step("from the inbox, the doctor opens the result table, types five values with Tab and saves", async () => {
    await doctor.reload();
    const inbox = doctor.getByRole("region", { name: "Pendências" });
    const result = inbox.getByRole("listitem").filter({ hasText: PATIENT_NAME });
    await actions.click(
      result.getByRole("button", {
        name: `Lançar valores do resultado de exame de ${PATIENT_NAME}`,
      }),
      "Valores",
    );
    const table = result.getByRole("form", { name: "Valores do resultado — Hemograma completo" });
    for (const [index, analyte] of BLOOD_COUNT.entries()) {
      const field = table.getByRole("textbox", { name: analyte.label, exact: true });
      // Opening the table lands on the first value; each `Tab` on the next one.
      await expect(field).toBeFocused();
      await doctor.keyboard.type(analyte.value);
      if (index < BLOOD_COUNT.length - 1) {
        await actions.press(field, "Tab", "next value");
      }
    }
    const hemoglobinRow = table.getByRole("row", { name: /^Hemoglobina/ });
    await expect(hemoglobinRow.getByText("Abaixo da referência")).toBeAttached();
    await expectNoSeriousAccessibilityViolations(doctor, "the lab result table");
    await actions.press(
      table.getByRole("textbox", { name: "HCM", exact: true }),
      "Enter",
      "Salvar valores",
    );
    await expect(table).toBeHidden();
    await expect(result).toContainText("Valores alterados");
  });

  report(actions, "Blood count from the inbox");
  expect(actions.count, actions.log.join(" → ")).toBeLessThanOrEqual(MAX_RESULT_ENTRY_ACTIONS);

  await openConsult(doctor, PATIENT_NAME);

  await test.step("in the consult that follows, Evolução shows the hemoglobin flagged low", async () => {
    const sidePanel = doctor.getByRole("complementary", {
      name: "Contexto clínico, exames e documentos",
    });
    await sidePanel.getByRole("tab", { name: /^Evolução/ }).click();
    const labs = sidePanel.getByRole("region", { name: "Exames laboratoriais" });
    const hemoglobin = labs.getByRole("button", { name: /^Hemoglobina/ });
    await expect(hemoglobin).toContainText("10,2 g/dL");
    await expect(hemoglobin).toContainText("Baixo");
    await expectNoSeriousAccessibilityViolations(doctor, "Evolução");

    await hemoglobin.click();
    const values = sidePanel.getByRole("table", { name: "Valores de Hemoglobina" });
    const point = values.getByRole("row").filter({ hasText: "10,2" });
    await expect(point).toContainText("Baixo");
    await expect(point).toContainText(DOCTOR_NAME);
    await expectNoSeriousAccessibilityViolations(
      doctor,
      "the Hemoglobina chart and table in Evolução",
    );
  });

  await signAndFinish(doctor, "Retorno com hemograma: anemia microcítica.");
  await doctor.context().close();
});

/**
 * Spec 04, ticket 20: the new structured screens (Pediatria and Gineco forms, prick test 2.0,
 * immunotherapy with "Em observação" on the home, and the USG report) pass axe without a serious
 * or critical violation. Each consult is a walk-in of a seeded patient, closed without a call.
 */
test("the Pediatria, Gineco, Alergologia and USG screens have no serious axe violation", async ({
  browser,
}) => {
  const reception = await signIn(browser, SECRETARY);
  const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });

  const child = "Pedro Henrique Oliveira Rocha";
  await checkIn(reception, { patientName: child, specialty: "Pediatria", room: "Consultório 2" });
  await openConsult(doctor, child);
  await test.step("the Pediatria form", async () => {
    await expect(doctor.getByText(/Peso ao nascer/).first()).toBeVisible();
    await expectNoSeriousAccessibilityViolations(doctor, "the Pediatria form");
  });
  await signAndFinish(doctor, "Consulta de puericultura.");

  const woman = "Juliana Mendes Carvalho";
  await checkIn(reception, {
    patientName: woman,
    specialty: "Ginecologia e Obstetrícia",
    room: "Consultório 2",
  });
  await openConsult(doctor, woman);
  await test.step("the Gineco form", async () => {
    await expect(doctor.getByText(/Data da última menstruação|DUM/).first()).toBeVisible();
    await expectNoSeriousAccessibilityViolations(doctor, "the Gineco form");
  });
  await signAndFinish(doctor, "Consulta ginecológica de rotina.");

  const allergic = "Rafael Nascimento Silva";
  await checkIn(reception, {
    patientName: allergic,
    specialty: "Alergologia e Imunologia",
    room: "Consultório 2",
  });
  await openConsult(doctor, allergic);
  await test.step("the prick test 2.0 and the immunotherapy, with a dose under observation", async () => {
    await expect(doctor.getByText("Prick Test (Teste Cutâneo de Puntura)")).toBeVisible();
    await expectNoSeriousAccessibilityViolations(
      doctor,
      "the Alergologia form with the prick test",
    );

    await doctor.getByRole("button", { name: "Nova imunoterapia" }).click();
    const course = doctor.getByRole("form", { name: "Nova imunoterapia" });
    await course.getByLabel("Alérgenos").fill("Dermatophagoides pteronyssinus");
    await course.getByLabel("Fabricante").fill("FDA Allergenic");
    await course.getByLabel("Lote").fill("L-2026-118");
    await course.getByLabel("Concentração").fill("1:1000");
    await expectNoSeriousAccessibilityViolations(doctor, "the new immunotherapy form");
    await course.getByRole("button", { name: "Iniciar imunoterapia" }).click();
    const apply = doctor.getByRole("form", { name: "Registrar aplicação" });
    await apply.getByLabel("Dose (ml)").fill("0.1");
    await apply.getByRole("button", { name: "Registrar aplicação" }).click();
    await expect(doctor.getByText(/Em observação/).first()).toBeVisible();
    await expectNoSeriousAccessibilityViolations(
      doctor,
      "the immunotherapy course with a dose under observation",
    );
  });
  await signAndFinish(doctor, "Rinite alérgica: imunoterapia iniciada.");

  await test.step('the doctor\'s home keeps the patient "Em observação"', async () => {
    await doctor.goto("/atendimento");
    const observations = doctor.getByRole("region", { name: "Imunoterapia em observação" });
    await expect(observations).toContainText(allergic);
    // The queue loads on its own: axe reads the page's one "Chamar próximo" once it has faded in,
    // not mid-transition.
    await expect(doctor.getByRole("button", { name: "Chamar próximo Alt+C" })).toHaveCSS(
      "opacity",
      "1",
    );
    await expectNoSeriousAccessibilityViolations(
      doctor,
      "the home with an immunotherapy under observation",
    );
  });

  const usgPatient = "Maria Clara Souza Santos";
  await checkIn(reception, {
    patientName: usgPatient,
    specialty: "Ultrassonografia",
    room: "Sala de Ultrassom",
  });
  await openConsult(doctor, usgPatient);
  await test.step("the USG report with a TI-RADS classification", async () => {
    await doctor.getByRole("combobox", { name: "Tipo de exame" }).selectOption("thyroid@1");
    await expect(doctor.getByText(/TI-RADS/).first()).toBeVisible();
    await expectNoSeriousAccessibilityViolations(doctor, "the USG report");
  });
  await signAndFinish(doctor, "USG de tireoide.");

  await reception.context().close();
  await doctor.context().close();
});
