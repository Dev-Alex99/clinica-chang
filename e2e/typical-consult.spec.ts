import { expect, test, type Browser, type Locator, type Page } from "./support/test";
import { LEGACY_CLINIC_ID } from "../src/db/clinic-id";
import { DEMO_IDS } from "../src/db/seed-demo-ids";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { ActionCounter, type CountableTarget } from "./support/action-counter";
import { resetStaffMfa } from "./support/reset-mfa";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database. Dra. Mariana also
// attends Clínica Geral; `beforeEach` resets her MFA so each scenario enrolls cleanly and does not
// depend on the order the spec files run in.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const DOCTOR_NAME = "Dra. Mariana Oliveira";
// A seeded adult whose only encounter today is finished, so reception checks him in without an
// appointment. Each scenario finishes his consult, so the other one can check him in again.
const PATIENT_NAME = "Marcos Vinícius Santana";
const PATIENT_ID = DEMO_IDS.patients.marcosVinicius;
const NORMAL_EXAM = "BEG, corado, hidratado. Exame neurológico sem alterações.";
const CHIEF_COMPLAINT = "Cefaleia há 3 dias";
const SUBJECTIVE = "Cefaleia tensional há 3 dias, sem sinais de alarme.";

/** Spec 03, "Métricas de éxito": actions per typical consult, and the mouse-route clicks. */
const MAX_ACTIONS = 10;
const MAX_CLICKS = 8;

interface CheckInOptions {
  readonly checksAccessibility: boolean;
  /** "Urgência" puts the patient at the head of the doctor's queue, whatever else waits there. */
  readonly priority?: "Normal" | "Urgência";
}

/** The reception part of both scenarios: walk-in check-in and triage from the queue row. */
async function checkInWithTriage(browser: Browser, options: CheckInOptions): Promise<void> {
  const reception = await signIn(browser, SECRETARY);
  await test.step("the secretary checks the patient in for Clínica Geral", async () => {
    await reception.getByRole("button", { name: "Check-in avulso" }).click();
    const walkIn = reception.getByRole("dialog");
    await walkIn.getByLabel("Paciente", { exact: true }).fill(PATIENT_NAME);
    await walkIn.getByRole("button", { name: new RegExp(PATIENT_NAME) }).click();
    await walkIn.getByLabel("Profissional", { exact: true }).selectOption({ label: DOCTOR_NAME });
    await walkIn
      .getByLabel("Especialidade", { exact: true })
      .selectOption({ label: "Clínica Geral" });
    await walkIn
      .getByLabel("Consultório / sala", { exact: true })
      .selectOption({ label: "Consultório 2" });
    await walkIn
      .getByLabel("Prioridade", { exact: true })
      .selectOption({ label: options.priority ?? "Normal" });
    await walkIn.getByRole("button", { name: "Confirmar check-in" }).click();
    await expect(walkIn).toBeHidden();
  });

  await test.step("the secretary records the triage from the queue row with Alt+T and saves with Ctrl+Enter", async () => {
    const row = reception
      .getByRole("article", { name: new RegExp(PATIENT_NAME) })
      .filter({ hasNotText: "Triagem ✓" });
    await row.focus();
    await row.press("Alt+t");
    const form = reception.getByRole("dialog", { name: `Triagem — ${PATIENT_NAME}` });
    await form.getByLabel("Motivo da consulta (relato na recepção)").fill(CHIEF_COMPLAINT);
    await form.getByLabel("PA Sistólica (mmHg)").fill("128");
    await form.getByLabel("PA Diastólica (mmHg)").fill("82");
    await form.getByLabel("FC (bpm)").fill("74");
    await form.getByLabel("Peso (kg)").fill("81,5");
    await form.getByLabel("Altura (cm)").fill("176");
    if (options.checksAccessibility) {
      await expectNoSeriousAccessibilityViolations(reception, "the triage form", "dialog[open]");
    }
    await form.getByLabel("Altura (cm)").press("Control+Enter");
    await expect(form).toBeHidden();
    await expect(
      reception.getByRole("article", { name: new RegExp(PATIENT_NAME) }).first(),
    ).toContainText("Triagem ✓");
    await reception.context().close();
  });
}

/**
 * The keyboard scenario's own normal-exam snippet, created through the API before the consult, so
 * the scenario never relies on the one the mouse scenario creates in "Meus modelos".
 */
async function createSnippet(doctor: Page, trigger: string): Promise<void> {
  const response = await doctor.request.post("/api/v1/templates", {
    headers: { "X-Clinic-Id": LEGACY_CLINIC_ID },
    data: {
      category: "SOAP_SNIPPET",
      title: `Exame físico normal (.${trigger})`,
      trigger,
      content: { section: "O", text: NORMAL_EXAM },
    },
  });
  expect(response.status(), await response.text()).toBe(201);
}

/** The doctor's keyboard as a counted target: keys and typing, never a click. */
function keyboardOf(page: Page): CountableTarget {
  return {
    click: () => Promise.reject(new Error("The keyboard-only consult never clicks.")),
    press: (key) => page.keyboard.press(key),
    fill: (value) => page.keyboard.type(value),
  };
}

/** Presses `key` (counted) until `target` has the focus, as a keyboard user tabs to a field. */
async function pressUntilFocused(
  actions: ActionCounter,
  keyboard: CountableTarget,
  key: string,
  target: Locator,
): Promise<void> {
  for (let presses = 0; presses < 6; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    await actions.press(keyboard, key);
  }
  await expect(target).toBeFocused();
}

function report(actions: ActionCounter, scenario: string): void {
  const summary = `${scenario}: ${actions.count} doctor actions, ${actions.clicks} clicks (typing excluded).\n${actions.log
    .map((entry, index) => `  ${index + 1}. ${entry}`)
    .join("\n")}`;
  test.info().annotations.push({ type: "action-count", description: String(actions.count) });
  process.stdout.write(`${summary}\n`);
}

/**
 * Doctor-first success metric (spec 03, "Métricas de éxito"; ceiling set by ticket 18): the
 * doctor's actions in a typical Clínica Geral consult, counted from "Chamar" to signing. Clicks
 * and key presses count; typing text does not. Each scenario brings its own snippet and checks the
 * patient in itself, so the keyboard one also runs alone (`--grep keyboard`).
 */
test.describe("typical Clínica Geral consult", () => {
  test.beforeEach(async () => {
    await resetStaffMfa([DOCTOR.email]);
  });

  test("the doctor's action count from call to signature stays within the ceiling", async ({
    browser,
  }) => {
    await checkInWithTriage(browser, { checksAccessibility: false });
    const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });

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
      await actions.click(waiting.getByRole("button", { name: "Chamar" }), "Chamar");
      const current = doctor
        .getByRole("region", { name: "Atendimento Atual" })
        .getByRole("article")
        .filter({ hasText: PATIENT_NAME });
      await actions.click(
        current.getByRole("button", { name: "Iniciar Atendimento" }),
        "Iniciar Atendimento",
      );
      await expect(current).toContainText("Em atendimento");
      await actions.click(
        current.getByRole("link", { name: "Abrir Prontuário Clínico" }),
        "Abrir Prontuário Clínico",
      );
      await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
    });

    await test.step("the reception triage is already in O, marked as such, without a click", async () => {
      await expect(doctor.getByText(`Motivo (triagem): ${CHIEF_COMPLAINT}`)).toBeVisible();
      const triage = doctor.getByRole("region", { name: "Triagem da recepção" });
      await expect(triage).toContainText(/Coletado na recepção às \d{2}:\d{2} por /);
      await expect(triage.getByRole("status")).toHaveText(
        "Sinais vitais preenchidos com a triagem. Revise e edite se necessário.",
      );
      await expect(doctor.getByLabel("PA Sistólica (mmHg)")).toHaveValue("128");
      await expect(doctor.getByLabel("Peso (kg)")).toHaveValue("81.5");
    });

    await test.step("the doctor writes S and expands the normal-exam snippet in O", async () => {
      await actions.fill(doctor.getByLabel("S — Subjetivo"), SUBJECTIVE);
      await expect(doctor.getByText(/^\d+ trechos? SOAP disponíve(l|is)$/)).toBeVisible();
      const objective = doctor.getByLabel("O — Objetivo");
      await actions.fill(objective, ".exn");
      await actions.press(objective, "Tab", "expand the .exn snippet");
      await expect(objective).toHaveValue(NORMAL_EXAM);
    });

    await test.step("the doctor adds one CID-10 with the keyboard", async () => {
      const search = doctor.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" });
      await actions.fill(search, "G44.2");
      await expect(doctor.getByRole("option", { name: /^CID-10 G44\.2/ })).toBeVisible();
      await actions.press(search, "Enter", "pick CID-10 G44.2");
      await expect(doctor.getByRole("button", { name: "Remover código G44.2" })).toBeVisible();
    });

    await test.step("the doctor prescribes her Paracetamol favorite and issues it with Ctrl+Enter", async () => {
      const sidePanel = doctor.getByRole("complementary", {
        name: "Contexto clínico, exames e documentos",
      });
      await actions.click(sidePanel.getByRole("tab", { name: /^Documentos/ }), "Documentos tab");
      const medication = sidePanel.getByRole("combobox", {
        name: "Buscar medicamento no catálogo",
      });
      await actions.fill(medication, "Paracetamol 500");
      await expect(
        doctor
          .getByRole("listbox", { name: "Buscar medicamento no catálogo" })
          .getByRole("option")
          .first(),
      ).toContainText("Paracetamol 500 mg (comprimido)");
      // Enter picks the first suggestion and applies Dra. Mariana's favorite (seeded) for it.
      await actions.press(medication, "Enter", "pick the Paracetamol favorite");
      await expect(
        sidePanel.getByRole("textbox", { name: "Orientações do medicamento" }),
      ).toHaveValue("Se cefaleia ou febre.");
      await expect(sidePanel.getByRole("spinbutton", { name: "Dias de tratamento" })).toHaveValue(
        "3",
      );
      await actions.press(medication, "Control+Enter", "Emitir");
      await expect(
        sidePanel.getByText("Documento emitido com sucesso e disponível em PDF."),
      ).toBeVisible();
    });

    await test.step("the doctor signs, finishes, sends a 30-day return and calls the next patient in one step", async () => {
      const chartUrl = doctor.url();
      await actions.click(
        doctor.getByRole("button", { name: "Assinar e finalizar…" }),
        "Assinar e finalizar…",
      );
      const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
      await expect(
        close.getByRole("checkbox", { name: "Chamar o próximo paciente" }),
      ).toBeChecked();
      await expect(close.getByText("G44.2", { exact: true })).toBeVisible();
      await expect(close.getByText("Receituário")).toBeVisible();
      // Typing the days asks for the return; Enter confirms the dialog.
      const days = close.getByRole("spinbutton", { name: "Retorno em dias" });
      await actions.fill(days, "30");
      await expect(
        close.getByRole("checkbox", { name: "Enviar sugestão à recepção" }),
      ).toBeChecked();
      await actions.press(days, "Enter", "Confirmar");

      // The home opens on the patient it called, "Iniciar Atendimento" ready for Enter.
      await expect(doctor).toHaveURL(/\/atendimento\?chamado=/);
      await expect(
        doctor
          .getByRole("region", { name: "Atendimento Atual" })
          .getByRole("button", { name: "Iniciar Atendimento" }),
      ).toBeFocused();

      // What was typed reached the signed record, not just the screen.
      await doctor.goto(chartUrl);
      await expect(doctor.getByText("Prontuário Assinado", { exact: true })).toBeVisible();
      await expect(doctor.getByLabel("S — Subjetivo")).toHaveValue(/^Cefaleia tensional há 3 dias/);
      await expect(doctor.getByLabel("O — Objetivo")).toHaveValue(NORMAL_EXAM);
      await expect(doctor.getByLabel("PA Sistólica (mmHg)")).toHaveValue("128");
    });

    report(actions, "Typical consult");
    expect(actions.count, actions.log.join(" → ")).toBeLessThanOrEqual(MAX_ACTIONS);
    expect(actions.clicks, actions.log.join(" → ")).toBeLessThanOrEqual(MAX_CLICKS);
    await doctor.context().close();
  });

  test("the same consult with the keyboard alone: no click after login, and no serious axe violation", async ({
    browser,
  }) => {
    await checkInWithTriage(browser, { checksAccessibility: true, priority: "Urgência" });
    const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });
    await createSnippet(doctor, "exk");
    const actions = new ActionCounter();
    const keyboard = keyboardOf(doctor);
    const current = doctor.getByRole("region", { name: "Atendimento Atual" });

    await test.step("Alt+C calls the patient, Enter starts and Enter opens the chart", async () => {
      const waiting = doctor
        .getByRole("region", { name: "Próximos na Fila" })
        .getByRole("listitem");
      await expect(waiting.first()).toContainText(PATIENT_NAME);
      await expect(waiting.first()).toContainText("Triagem ✓");
      await expectNoSeriousAccessibilityViolations(doctor, "the professional's home");
      await actions.press(keyboard, "Alt+c", "Chamar o próximo");
      await expect(
        current.getByRole("button", { name: `Iniciar Atendimento de ${PATIENT_NAME}` }),
      ).toBeFocused();
      await actions.press(keyboard, "Enter", "Iniciar Atendimento");
      await expect(
        current.getByRole("link", { name: `Abrir Prontuário Clínico de ${PATIENT_NAME}` }),
      ).toBeFocused();
      await actions.press(keyboard, "Enter", "Abrir Prontuário Clínico");
      await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
      await expect(doctor.getByLabel("PA Sistólica (mmHg)")).toHaveValue("128");
      await expectNoSeriousAccessibilityViolations(doctor, "the clinical workspace");
    });

    await test.step("Alt+1 and Alt+2 reach S and O; .exk + Tab expands the snippet", async () => {
      await actions.press(keyboard, "Alt+1", "S — Subjetivo");
      await expect(doctor.getByLabel("S — Subjetivo")).toBeFocused();
      await actions.fill(keyboard, SUBJECTIVE);
      await actions.press(keyboard, "Alt+2", "O — Objetivo");
      const objective = doctor.getByLabel("O — Objetivo");
      await expect(objective).toBeFocused();
      await actions.fill(keyboard, ".exk");
      await actions.press(keyboard, "Tab", "expand the .exk snippet");
      await expect(objective).toHaveValue(NORMAL_EXAM);
    });

    await test.step("Alt+D searches the CID and Enter adds it", async () => {
      await actions.press(keyboard, "Alt+d", "Buscar CID-10");
      await expect(doctor.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" })).toBeFocused();
      await actions.fill(keyboard, "G44.2");
      await expect(doctor.getByRole("option", { name: /^CID-10 G44\.2/ })).toBeVisible();
      await actions.press(keyboard, "Enter", "pick CID-10 G44.2");
      await expect(doctor.getByRole("button", { name: "Remover código G44.2" })).toBeVisible();
    });

    await test.step("Alt+R opens a prescription, Enter applies the favorite and Ctrl+Enter issues it", async () => {
      await actions.press(keyboard, "Alt+r", "Nova receita");
      const sidePanel = doctor.getByRole("complementary", {
        name: "Contexto clínico, exames e documentos",
      });
      await expect(
        sidePanel.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      ).toBeFocused();
      await actions.fill(keyboard, "Paracetamol 500");
      await expect(
        doctor
          .getByRole("listbox", { name: "Buscar medicamento no catálogo" })
          .getByRole("option")
          .first(),
      ).toContainText("Paracetamol 500 mg (comprimido)");
      await actions.press(keyboard, "Enter", "pick the Paracetamol favorite");
      await expect(
        sidePanel.getByRole("textbox", { name: "Orientações do medicamento" }),
      ).toHaveValue("Se cefaleia ou febre.");
      await actions.press(keyboard, "Control+Enter", "Emitir");
      await expect(
        sidePanel.getByText("Documento emitido com sucesso e disponível em PDF."),
      ).toBeVisible();
    });

    await test.step("Ctrl+Shift+Enter opens the close, the return is typed and Enter confirms", async () => {
      await actions.press(keyboard, "Control+Shift+Enter", "Assinar, finalizar e chamar próximo");
      const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
      await expect(close.getByText("G44.2", { exact: true })).toBeVisible();
      await expectNoSeriousAccessibilityViolations(doctor, "the close dialog", "dialog[open]");
      const days = close.getByRole("spinbutton", { name: "Retorno em dias" });
      await pressUntilFocused(actions, keyboard, "Shift+Tab", days);
      await actions.fill(keyboard, "30");
      await actions.press(keyboard, "Enter", "Confirmar");
      await expect(doctor).toHaveURL(/\/atendimento(\?|$)/);
    });

    await test.step("Ctrl+K opens the patient search, and the read-only chart opens", async () => {
      await expect(doctor.getByRole("heading", { name: "Minha Fila Hoje" })).toBeVisible();
      await actions.press(keyboard, "Control+k", "Buscar paciente");
      const palette = doctor.getByRole("dialog", { name: "Buscar paciente" });
      await expect(
        palette.getByRole("combobox", { name: "Buscar paciente por nome, CPF, CNS ou telefone" }),
      ).toBeFocused();
      await actions.fill(keyboard, "Marcos");
      await expect(palette.getByRole("option").first()).toContainText(PATIENT_NAME);
      await expectNoSeriousAccessibilityViolations(
        doctor,
        "the Ctrl+K patient search",
        "dialog[open]",
      );
      await actions.press(keyboard, "Escape", "close the search");
      await expect(palette).toBeHidden();

      await doctor.goto(`/pacientes/${PATIENT_ID}/prontuario`);
      await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
      await expect(doctor.getByText("Carregando histórico clínico...")).toBeHidden();
      await expectNoSeriousAccessibilityViolations(doctor, "the read-only chart");
    });

    report(actions, "Keyboard-only consult");
    expect(actions.clicks).toBe(0);
    await doctor.context().close();
  });
});
