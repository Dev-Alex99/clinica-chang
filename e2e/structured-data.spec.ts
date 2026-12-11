import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { LEGACY_CLINIC_ID } from "../src/db/clinic-id";
import { DEMO_IDS } from "../src/db/seed-demo-ids";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { ActionCounter } from "./support/action-counter";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database (see typical-consult).
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const DOCTOR_NAME = "Dra. Mariana Oliveira";
// The seeded adult man the consult scenarios check in without an appointment; this scenario
// finishes his consult without calling anyone, so typical-consult checks him in again after it.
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

async function idOf(response: Awaited<ReturnType<Page["request"]["post"]>>): Promise<string> {
  const body: unknown = await response.json();
  expect(response.ok(), JSON.stringify(body)).toBe(true);
  return createdSchema.parse(body).data.id;
}

/**
 * Spec 04, costura 6: a received blood count's values are typed from the doctor's inbox, the
 * result reads "Valores alterados", and the consult that follows shows the point flagged in
 * "Evolução". The result table and "Evolução" pass axe without a serious or critical violation.
 */
test("the doctor records a received blood count from the inbox and the next consult shows it in Evolução", async ({ browser }) => {
  const reception = await signIn(browser, SECRETARY);
  await test.step("the patient returns with his lab report: the secretary checks him in for Clínica Geral", async () => {
    await reception.getByRole("button", { name: "Check-in Avulso" }).click();
    const walkIn = reception.getByRole("dialog");
    await walkIn.getByLabel("Paciente *").fill(PATIENT_NAME);
    await walkIn.getByRole("button", { name: new RegExp(PATIENT_NAME) }).click();
    await walkIn.getByLabel("Profissional *").selectOption({ label: DOCTOR_NAME });
    await walkIn.getByLabel("Especialidade *").selectOption({ label: "Clínica Geral" });
    await walkIn.getByLabel("Consultório / Sala *").selectOption({ label: "Consultório 2" });
    await walkIn.getByLabel("Prioridade *").selectOption({ label: "Normal" });
    await walkIn.getByRole("button", { name: "Confirmar Check-in" }).click();
    await expect(walkIn).toBeHidden();
  });

  const doctor = await signIn(browser, DOCTOR, { landsOn: /\/atendimento$/ });

  await test.step("the doctor's hemograma order receives its PDF, registered by the reception", async () => {
    // Set up through the API: the order of an earlier consult and the lab report's PDF (only a
    // doctor uploads files); the reception registers the result's arrival, as it does every day.
    const examOrderId = await idOf(
      await doctor.request.post("/api/v1/exam-orders", {
        headers: CLINIC_HEADERS,
        data: { patientId: PATIENT_ID, examName: "Hemograma Completo", clinicalIndication: "Astenia." },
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
      result.getByRole("button", { name: `Lançar valores do resultado de exame de ${PATIENT_NAME}` }),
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
    await actions.press(table.getByRole("textbox", { name: "HCM", exact: true }), "Enter", "Salvar valores");
    await expect(table).toBeHidden();
    await expect(result).toContainText("Valores alterados");
  });

  process.stdout.write(
    `Blood count from the inbox: ${actions.count} doctor actions, ${actions.clicks} clicks (typing excluded).\n${actions.log
      .map((entry, index) => `  ${index + 1}. ${entry}`)
      .join("\n")}\n`,
  );
  test.info().annotations.push({ type: "action-count", description: String(actions.count) });
  expect(actions.count, actions.log.join(" → ")).toBeLessThanOrEqual(MAX_RESULT_ENTRY_ACTIONS);

  await test.step("in the consult that follows, Evolução shows the hemoglobin flagged low", async () => {
    const waiting = doctor.getByRole("region", { name: "Próximos na Fila" }).getByRole("listitem").filter({ hasText: PATIENT_NAME });
    await waiting.getByRole("button", { name: "Chamar" }).click();
    const current = doctor.getByRole("region", { name: "Atendimento Atual" }).getByRole("article").filter({ hasText: PATIENT_NAME });
    await current.getByRole("button", { name: "Iniciar Atendimento" }).click();
    await current.getByRole("link", { name: "Abrir Prontuário Clínico" }).click();
    await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();

    const sidePanel = doctor.getByRole("complementary", { name: "Contexto clínico, exames e documentos" });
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
    await expectNoSeriousAccessibilityViolations(doctor, "the Hemoglobina chart and table in Evolução");
  });

  await test.step("the doctor signs and finishes the consult without calling anyone", async () => {
    await doctor.getByLabel("S — Subjetivo").fill("Retorno com hemograma: anemia microcítica.");
    await doctor.getByRole("button", { name: "Assinar e finalizar" }).click();
    const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
    await close.getByRole("button", { name: "Assinar e finalizar" }).click();
    await expect(doctor.getByText("Prontuário assinado e atendimento finalizado com sucesso.")).toBeVisible();
  });
  await doctor.context().close();
});
