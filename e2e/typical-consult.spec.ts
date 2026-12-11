import { expect, test } from "@playwright/test";
import { ActionCounter } from "./support/action-counter";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database. Dra. Mariana also
// attends Clínica Geral and, unlike the ADMIN doctor, signs in without enrolling an authenticator,
// so this scenario does not depend on the order the spec files run in.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const DOCTOR_NAME = "Dra. Mariana Oliveira";
// A seeded adult with no encounter waiting today, so reception checks him in without an appointment.
const PATIENT_NAME = "Marcos Vinícius Santana";
const NORMAL_EXAM = "BEG, corado, hidratado. Exame neurológico sem alterações.";
const CHIEF_COMPLAINT = "Cefaleia há 3 dias";

/**
 * Doctor-first success metric (spec 03, "Métricas de éxito"): the doctor's actions in a typical
 * Clínica Geral consult, counted from "Chamar" to signing. Clicks and key presses count; typing
 * text does not. No ceiling is asserted yet: each spec 03 ticket that shortens the flow moves this
 * scenario to the new path, and ticket 18 turns the target into an assertion.
 */
test("typical Clínica Geral consult: the doctor's action count from call to signature", async ({ browser }) => {
  const reception = await signIn(browser, SECRETARY);
  await test.step("the secretary checks the patient in for Clínica Geral", async () => {
    await reception.getByRole("button", { name: "Check-in Avulso" }).click();
    const walkIn = reception.getByRole("dialog");
    await walkIn.getByLabel("Paciente *").fill(PATIENT_NAME);
    await walkIn.getByRole("button", { name: new RegExp(PATIENT_NAME) }).click();
    await walkIn.getByLabel("Profissional *").selectOption({ label: DOCTOR_NAME });
    await walkIn.getByLabel("Especialidade *").selectOption({ label: "Clínica Geral" });
    await walkIn.getByLabel("Consultório / Sala *").selectOption({ label: "Consultório 2" });
    await walkIn.getByRole("button", { name: "Confirmar Check-in" }).click();
    await expect(walkIn).toBeHidden();
  });

  await test.step("the secretary records the triage from the queue row with Alt+T and saves with Ctrl+Enter", async () => {
    const row = reception.getByRole("article", { name: new RegExp(PATIENT_NAME) });
    await row.focus();
    await row.press("Alt+t");
    const form = reception.getByRole("dialog", { name: `Triagem — ${PATIENT_NAME}` });
    await form.getByLabel("Motivo da consulta (relato na recepção)").fill(CHIEF_COMPLAINT);
    await form.getByLabel("PA Sistólica (mmHg)").fill("128");
    await form.getByLabel("PA Diastólica (mmHg)").fill("82");
    await form.getByLabel("FC (bpm)").fill("74");
    await form.getByLabel("Peso (kg)").fill("81,5");
    await form.getByLabel("Altura (cm)").fill("176");
    await form.getByLabel("Altura (cm)").press("Control+Enter");
    await expect(form).toBeHidden();
    await expect(row).toContainText("Triagem ✓");
    await reception.context().close();
  });

  const doctor = await signIn(browser, DOCTOR, { landsOn: /\/atendimento$/ });

  await test.step("before the consult, the doctor keeps a normal-exam snippet in Meus modelos", async () => {
    await doctor.goto("/atendimento/modelos");
    await doctor.getByRole("button", { name: "Novo trecho SOAP" }).click();
    await doctor.getByLabel("Título do modelo").fill("Exame físico normal");
    await doctor.getByLabel("Atalho (opcional, ex.: ivas)").fill("exn");
    await doctor.getByLabel("Seção").selectOption({ label: "O — Objetivo" });
    await doctor.getByLabel("Texto do trecho").fill(NORMAL_EXAM);
    await doctor.getByRole("button", { name: "Criar modelo" }).click();
    await expect(doctor.getByText('Modelo "Exame físico normal" criado.')).toBeVisible();
    await doctor.goto("/atendimento");
  });

  const actions = new ActionCounter();

  await test.step("the doctor sees the triage on the queue row, calls the patient, starts and opens the chart", async () => {
    const waiting = doctor
      .getByRole("region", { name: "Próximos na Fila" })
      .getByRole("listitem")
      .filter({ hasText: PATIENT_NAME });
    await expect(waiting).toContainText("Triagem ✓");
    await expect(waiting).toContainText(CHIEF_COMPLAINT);
    await actions.click(waiting.getByRole("button", { name: "Chamar" }));
    const current = doctor
      .getByRole("region", { name: "Atendimento Atual" })
      .getByRole("article")
      .filter({ hasText: PATIENT_NAME });
    await actions.click(current.getByRole("button", { name: "Iniciar Atendimento" }));
    await expect(current).toContainText("Em Atendimento");
    await actions.click(current.getByRole("link", { name: "Abrir Prontuário Clínico" }));
    await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
  });

  await test.step("the doctor brings the reception triage into the prontuário", async () => {
    await expect(doctor.getByText(`Motivo (triagem): ${CHIEF_COMPLAINT}`)).toBeVisible();
    const triage = doctor.getByRole("region", { name: "Triagem da recepção" });
    await expect(triage).toContainText(/Coletado na recepção às \d{2}:\d{2} por /);
    await actions.click(triage.getByRole("button", { name: "Usar no prontuário" }));
    await expect(doctor.getByLabel("PA Sistólica (mmHg)")).toHaveValue("128");
    await expect(doctor.getByLabel("Peso (kg)")).toHaveValue("81.5");
  });

  await test.step("the doctor writes S and expands the normal-exam snippet in O", async () => {
    await actions.fill(doctor.getByLabel("S — Subjetivo"), "Cefaleia tensional há 3 dias, sem sinais de alarme.");
    await expect(doctor.getByText("1 trecho SOAP disponível")).toBeVisible();
    const objective = doctor.getByLabel("O — Objetivo");
    await actions.fill(objective, ".exn");
    await actions.press(objective, "Tab");
    await expect(objective).toHaveValue(NORMAL_EXAM);
  });

  await test.step("the doctor adds one CID-10 with the keyboard", async () => {
    const search = doctor.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" });
    await actions.fill(search, "G44.2");
    await expect(doctor.getByRole("option", { name: /^CID-10 G44\.2/ })).toBeVisible();
    await actions.press(search, "Enter");
    await expect(doctor.getByRole("button", { name: "Remover código G44.2" })).toBeVisible();
  });

  await test.step("the doctor prescribes her Paracetamol favorite and issues it with Ctrl+Enter", async () => {
    const sidePanel = doctor.getByRole("complementary", { name: "Contexto clínico, exames e documentos" });
    await actions.click(sidePanel.getByRole("tab", { name: /^Documentos/ }));
    await actions.click(sidePanel.getByRole("button", { name: "Receituário Simples" }));
    const medication = sidePanel.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
    await actions.fill(medication, "Paracetamol 500");
    await expect(
      doctor
        .getByRole("listbox", { name: "Buscar medicamento no catálogo" })
        .getByRole("option")
        .first(),
    ).toContainText("Paracetamol 500 mg (comprimido)");
    // Enter picks the first suggestion and applies Dra. Mariana's favorite (seeded) for it.
    await actions.press(medication, "Enter");
    await expect(sidePanel.getByRole("textbox", { name: "Orientações do medicamento" })).toHaveValue("Se cefaleia ou febre.");
    await expect(sidePanel.getByRole("spinbutton", { name: "Dias de tratamento" })).toHaveValue("3");
    await actions.press(medication, "Control+Enter");
    await expect(sidePanel.getByText("Documento emitido com sucesso e disponível em PDF.")).toBeVisible();
  });

  await test.step("the doctor sends a 30-day return to reception", async () => {
    await actions.click(doctor.getByRole("button", { name: "Encaminhar / Retorno" }));
    const request = doctor.getByRole("dialog", { name: "Encaminhamento interno ou sugestão de retorno" });
    await actions.click(request.getByRole("tab", { name: "Sugerir Retorno" }));
    // 30 days is the preset already chosen; the doctor only confirms it.
    await expect(request.getByLabel("Dias personalizados para retorno")).toHaveValue("30");
    await actions.click(request.getByRole("button", { name: "Avisar Recepção" }));
    await expect(doctor.getByText("Sugestão de retorno em 30 dias enviada à recepção.")).toBeVisible();
  });

  await test.step("the doctor signs and finishes", async () => {
    await actions.click(doctor.getByRole("button", { name: "Assinar e finalizar" }));
    await actions.click(doctor.getByRole("dialog").getByRole("button", { name: "Assinar e finalizar" }));
    await expect(doctor.getByText("Atendimento finalizado com sucesso.")).toBeVisible();

    // What was typed reached the signed record, not just the screen.
    await doctor.reload();
    await expect(doctor.getByLabel("S — Subjetivo")).toHaveValue(/^Cefaleia tensional há 3 dias/);
    await expect(doctor.getByLabel("O — Objetivo")).toHaveValue(NORMAL_EXAM);
    await expect(doctor.getByLabel("PA Sistólica (mmHg)")).toHaveValue("128");
  });

  const summary = `Typical consult: ${actions.count} doctor actions (clicks and key presses; typing excluded).`;
  test.info().annotations.push({ type: "action-count", description: String(actions.count) });
  await test.info().attach("action-count", { body: `${summary}\n`, contentType: "text/plain" });
  process.stdout.write(`${summary}\n`);
});
