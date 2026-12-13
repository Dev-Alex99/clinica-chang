import { expect, test } from "./support/test";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "admin.medico@clinicachang.local", password: "DevOnly!AdminDoctor2026" };
// Seeded as CONFIRMED today with Dr. Carlos Chang, so reception can check him in.
const PATIENT_NAME = "Antônio Carlos Pereira Lima";

/** `dd/mm/aaaa` moved by `days` calendar days. */
function shiftPtBrDate(ptBr: string, days: number): string {
  const [day = 0, month = 0, year = 0] = ptBr.split("/").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(shifted.getUTCDate())}/${pad(shifted.getUTCMonth() + 1)}/${shifted.getUTCFullYear()}`;
}

test("reception checks a patient in and the doctor records a SOAP note and issues a prescription PDF", async ({
  browser,
}) => {
  await test.step("the secretary checks the patient in from today's agenda", async () => {
    const reception = await signIn(browser, SECRETARY);
    // The reception's sections are routes of the app bar, its one navigation (09/03): reloading
    // keeps the agenda and "Back" returns.
    const sections = reception.getByRole("navigation", { name: "Principal" });
    await sections.getByRole("link", { name: "Agenda" }).click();
    await expect(reception).toHaveURL(/\/recepcao\/agenda$/);
    await reception.reload();
    await expect(sections.getByRole("link", { name: "Agenda" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await reception.goBack();
    await expect(reception).toHaveURL(/\/recepcao$/);
    await expect(reception.getByRole("heading", { name: "Aguardando" })).toBeVisible();
    await reception.goForward();
    await expect(reception).toHaveURL(/\/recepcao\/agenda$/);
    // QA 06/04 (F02, F16): the date reads dd/mm/aaaa, and each day stepped to is a history entry.
    const agendaDate = reception.getByLabel("Data da agenda");
    const today = await agendaDate.inputValue();
    expect(today).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    await reception.getByRole("button", { name: "Próximo dia" }).click();
    await expect(agendaDate).toHaveValue(shiftPtBrDate(today, 1));
    await reception.getByRole("button", { name: "Próximo dia" }).click();
    await expect(agendaDate).toHaveValue(shiftPtBrDate(today, 2));
    await reception.goBack();
    await expect(agendaDate).toHaveValue(shiftPtBrDate(today, 1));
    await reception.goBack();
    await expect(agendaDate).toHaveValue(today);
    await expect(reception).toHaveURL(/\/recepcao\/agenda$/);
    await reception
      .getByRole("region", { name: "Grade de Dr. Carlos Chang" })
      .getByRole("button", { name: "Check-in" })
      .click();
    await expect(
      reception.getByRole("status").filter({ hasText: "Check-in realizado!" }),
    ).toContainText(PATIENT_NAME);
    await reception.context().close();
  });

  // ADMIN and DOCTOR: lands on Início (spec 05, decision D-C).
  const doctor = await signIn(browser, DOCTOR, {
    enrollsMfa: true,
    auditsAccessibility: true,
    landsOn: /\/atendimento$/,
  });

  await test.step("the doctor calls the patient and starts the encounter", async () => {
    await doctor.getByRole("link", { name: "Início" }).click();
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
    await expect(current).toContainText("Em atendimento");
    await current.getByRole("link", { name: "Abrir Prontuário Clínico" }).click();
    await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
  });

  await test.step("the doctor writes a minimal SOAP note and saves it", async () => {
    await doctor.getByLabel("S — Subjetivo").fill("Retorno para controle pressórico, sem queixas.");
    await doctor.getByLabel("O — Objetivo").fill("PA 130x85 mmHg, FC 72 bpm.");
    await doctor.getByLabel("A — Avaliação").fill("Hipertensão arterial controlada.");
    await doctor.getByLabel("P — Plano Terapêutico").fill("Manter conduta e retorno em 30 dias.");
    await doctor.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(doctor.getByText("Rascunho do prontuário salvo com sucesso.")).toBeVisible();
  });

  await test.step("on a landscape tablet the side panel sits beside the form and collapses", async () => {
    await doctor.setViewportSize({ width: 1024, height: 768 });
    const soap = doctor.getByRole("region", { name: "Evolução Clínica (SOAP)" });
    const sidePanel = doctor.getByRole("complementary", {
      name: "Contexto clínico, exames e documentos",
    });
    const formBefore = await soap.boundingBox();
    const panel = await sidePanel.boundingBox();
    if (formBefore === null || panel === null) {
      throw new Error("The SOAP form or the side panel is not laid out.");
    }
    expect(panel.x).toBeGreaterThanOrEqual(formBefore.x + formBefore.width);
    expect(panel.y).toBeLessThan(formBefore.y + formBefore.height);

    await doctor.getByRole("button", { name: "Recolher painel" }).click();
    await expect(sidePanel).toBeHidden();
    const formCollapsed = await soap.boundingBox();
    if (formCollapsed === null) {
      throw new Error("The SOAP form is not laid out.");
    }
    // The form takes the sidebar's place: it spans to where the panel ended.
    expect(formCollapsed.x + formCollapsed.width).toBeCloseTo(panel.x + panel.width, 0);

    await doctor.getByRole("button", { name: "Mostrar painel" }).click();
    await expect(sidePanel).toBeVisible();
  });

  await test.step("the doctor issues a simple prescription and its PDF downloads", async () => {
    const sidePanel = doctor.getByRole("complementary", {
      name: "Contexto clínico, exames e documentos",
    });
    await sidePanel.getByRole("tab", { name: /^Documentos/ }).click();
    await sidePanel
      .getByRole("combobox", { name: "Buscar medicamento no catálogo" })
      .fill("Paracetamol");
    await doctor
      .getByRole("listbox", { name: "Buscar medicamento no catálogo" })
      .getByRole("option", { name: /^Paracetamol 500 mg \(comprimido\)/ })
      .click();
    await sidePanel.getByRole("button", { name: "+ Adicionar Medicamento" }).click();
    await expect(
      sidePanel.getByRole("listitem").filter({ hasText: "Paracetamol 500 mg" }),
    ).toBeVisible();
    await expect(sidePanel.getByText("Será emitida 1 receita: Simples (1 item)")).toBeVisible();
    await sidePanel.getByRole("button", { name: "Emitir Documento (PDF)" }).click();
    await expect(
      sidePanel.getByText("Documento emitido com sucesso e disponível em PDF."),
    ).toBeVisible();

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

  await test.step("the doctor finds the patient in Meus pacientes and opens the chart", async () => {
    await doctor.setViewportSize({ width: 1440, height: 900 });
    await doctor
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name: "Pacientes" })
      .click();
    await expect(doctor).toHaveURL(/\/pacientes$/);
    await expect(doctor.getByRole("heading", { level: 1, name: "Meus pacientes" })).toBeVisible();

    const patients = doctor.getByRole("table", { name: "Pacientes atendidos" });
    await patients.getByRole("link", { name: PATIENT_NAME }).click();
    await expect(doctor).toHaveURL(/\/pacientes\/[0-9a-f-]+\/prontuario$/);
    await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
  });
});
