import { expect, test, type Page } from "./support/test";
import { signIn } from "./support/staff-session";

// QA 06/07: closing a dialog whose opener is gone (a booked slot, a refunded payment) leaves the
// focus in the page, never on <body>. The global fixture fails any test where it does; these
// walks reach the flows the other specs do not.

const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };

async function expectFocusInPage(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName ?? "NONE"))
    .not.toMatch(/^(BODY|NONE)$/);
}

test("booking a free slot gives the focus back to the professional's grid", async ({ browser }) => {
  const page = await signIn(browser, SECRETARY);
  await page.goto("/recepcao/agenda");

  await page
    .getByRole("button", { name: /^Agendar entre/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Agendar horário" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Paciente" }).fill("Maria");
  await dialog
    .getByRole("group", { name: "Pacientes encontrados" })
    .getByRole("button")
    .first()
    .click();
  // The last free time of the row: another spec of the run may have booked the first one.
  const times = dialog.getByLabel("Horário", { exact: true });
  const lastTime = await times.locator("option").last().getAttribute("value");
  await times.selectOption(lastTime ?? "");
  await dialog.getByRole("button", { name: "Confirmar agendamento" }).click();

  await expect(dialog).toBeHidden();
  await expectFocusInPage(page);
  await page.context().close();
});

test("refunding a payment gives the focus back to its row", async ({ browser }) => {
  const page = await signIn(browser, SECRETARY);
  await page.goto("/financeiro");

  await page.getByRole("button", { name: "Registrar pagamento" }).first().click();
  const register = page.getByRole("dialog", { name: "Registrar pagamento" });
  await register.getByLabel("Paciente").fill("Maria");
  await register
    .getByRole("list", { name: "Pacientes encontrados" })
    .getByRole("button")
    .first()
    .click();
  await register.getByLabel("Serviço").fill("Consulta de retorno");
  await register.getByLabel("Valor (R$)").fill("150,00");
  await register.getByLabel("Pix").check();
  await register.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(register).toBeHidden();
  await expectFocusInPage(page);

  await page
    .getByRole("button", { name: /^Mais ações para o recibo/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Estornar pagamento" }).click();
  const refund = page.getByRole("dialog", { name: "Estornar pagamento" });
  await refund.getByLabel("Motivo do estorno").fill("Pagamento lançado em duplicidade");
  await refund.getByRole("button", { name: "Confirmar estorno" }).click();

  await expect(refund).toBeHidden();
  await expectFocusInPage(page);
  await page.context().close();
});
