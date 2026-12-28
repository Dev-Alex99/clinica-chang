import { expect, test } from "./support/test";
import { expectNoSeriousAccessibilityViolations } from "./support/accessibility";
import { signIn } from "./support/staff-session";

// Dev-only staff created by `src/db/seed.ts` in the disposable E2E database.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };

/**
 * Legal tickets 1-3 (2026-12-16): the pre-cadastro asks for the acknowledgement of the clinic's
 * privacy notice (required, linked) and optional consents (unticked); the reception sees them in
 * the patient's ficha and revokes a consent by appending a revocation.
 */
test("pre-cadastro records the privacy notice acknowledgement and the reception revokes a consent", async ({
  browser,
}) => {
  const fullName = `Paciente Privacidade ${Date.now().toString(36)}`;
  const reception = await signIn(browser, SECRETARY);
  await reception.goto("/recepcao/pacientes");

  const linkUrl = await test.step("reception generates a pre-cadastro link", async () => {
    await reception.getByRole("button", { name: "Link de pré-cadastro" }).click();
    const dialog = reception.getByRole("dialog", { name: "Link de pré-cadastro" });
    await dialog.getByLabel("Nome do paciente").fill(fullName);
    await dialog.getByRole("button", { name: "Gerar link" }).click();
    const url = await dialog.getByLabel("Link de uso único").inputValue();
    await dialog.getByRole("button", { name: "Concluir" }).click();
    return url;
  });

  await test.step("the patient must acknowledge the notice; the optional consents start unticked", async () => {
    const context = await browser.newContext();
    const patient = await context.newPage();
    await patient.goto(linkUrl);
    await expect(
      patient.getByRole("heading", { level: 1, name: "Pré-cadastro do paciente" }),
    ).toBeVisible();

    await patient.getByLabel("Data de nascimento").fill("12/05/1990");
    await patient.getByLabel("Sexo biológico").selectOption("FEMALE");
    await patient.getByLabel("Não consta").check();
    await patient.getByLabel("Telefone (WhatsApp)").fill("71999998888");

    const acknowledgement = patient.getByRole("checkbox", {
      name: /Li e entendi o Aviso de Privacidade/,
    });
    await expect(acknowledgement).not.toBeChecked();
    await expect(patient.getByRole("checkbox", { name: /Lembretes e avisos/ })).not.toBeChecked();
    await expect(patient.getByRole("checkbox", { name: /Uso de imagem/ })).not.toBeChecked();

    await patient.getByRole("button", { name: "Enviar pré-cadastro" }).click();
    await expect(
      patient.getByText("Confirme que leu o Aviso de Privacidade para enviar o pré-cadastro."),
    ).toBeVisible();
    await expect(acknowledgement).toBeFocused();

    const footerNotice = patient
      .getByRole("contentinfo")
      .getByRole("link", { name: "Aviso de Privacidade" });
    const noticeHref = await footerNotice.getAttribute("href");
    expect(noticeHref).toMatch(/^\/privacidade\/[a-z0-9-]+$/);

    await acknowledgement.check();
    await patient.getByRole("checkbox", { name: /Lembretes e avisos/ }).check();
    await expectNoSeriousAccessibilityViolations(patient, "the pre-cadastro with its privacy part");
    await patient.getByRole("button", { name: "Enviar pré-cadastro" }).click();
    await expect(
      patient.getByRole("heading", { level: 1, name: "Pré-cadastro enviado" }),
    ).toBeVisible();

    await patient.goto(noticeHref ?? "/privacidade");
    await expect(
      patient.getByRole("heading", { level: 1, name: /^Aviso de Privacidade para Pacientes — / }),
    ).toBeVisible();
    await expect(patient.getByText(/\[|\]/)).toHaveCount(0);
    await expectNoSeriousAccessibilityViolations(patient, "the clinic's privacy notice");
    await context.close();
  });

  await test.step("the login's privacy link explains the clinics' notices without listing any clinic", async () => {
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto("/login");
    await visitor.getByRole("link", { name: "Avisos de Privacidade" }).click();
    await expect(visitor).toHaveURL(/\/privacidade$/);
    await expect(
      visitor.getByRole("heading", { level: 1, name: "Avisos de Privacidade" }),
    ).toBeVisible();
    await expect(visitor.getByText(/link de pré-cadastro/)).toBeVisible();
    // The seeded clinics' names and notice links appear nowhere on the page.
    await expect(visitor.locator('a[href^="/privacidade/"]')).toHaveCount(0);
    await expect(visitor.getByText(/Clínica Chang|Clínica Demo Ilhéus/)).toHaveCount(0);
    await expectNoSeriousAccessibilityViolations(visitor, "the privacy notices page");

    const missingResponse = await visitor.goto("/privacidade/clinica-que-nao-existe");
    expect(missingResponse?.status()).toBe(404);
    await expect(
      visitor.getByRole("heading", { level: 1, name: "Aviso de privacidade não encontrado" }),
    ).toBeVisible();
    await context.close();
  });

  await test.step("reception sees the records in the ficha and revokes the consent", async () => {
    await reception.reload();
    await reception.getByRole("searchbox").fill(fullName);
    await reception.getByRole("button", { name: `Privacidade (LGPD) de ${fullName}` }).click();
    const dialog = reception.getByRole("dialog", { name: "Privacidade (LGPD)" });

    await expect(
      dialog.getByText(/Ciência registrada em .* pelo link de pré-cadastro/),
    ).toBeVisible();
    await expect(dialog.getByText(/Autorizado em .* pelo link de pré-cadastro/)).toBeVisible();
    await expect(dialog.getByText("Sem registro")).toHaveCount(1);

    await dialog.getByRole("button", { name: "Revogar Lembretes e avisos" }).click();
    await expect(dialog.getByText(/Revogado em .* na recepção/)).toBeVisible();
    await expectNoSeriousAccessibilityViolations(
      reception,
      "the patient's privacy dialog",
      "dialog",
    );
  });
});
