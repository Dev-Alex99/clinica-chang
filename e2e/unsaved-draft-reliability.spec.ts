import { expect, test, type Page } from "./support/test";
import { z } from "zod";
import { LEGACY_CLINIC_ID } from "../src/db/clinic-id";
import { resetStaffMfa } from "./support/reset-mfa";
import { openAccountMenu, signIn } from "./support/staff-session";

// Reliability audit 2026-12-16, tickets 01 and 02. Dra. Mariana writes a consult with the network
// down, closes the tab, and gets the text back from the encrypted local copy; then a save from
// another tab lands between her last save and her signature, and the signature is refused.
// Marcos is free again after typical-consult, and this spec finishes his consult as well.
const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };
const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const DOCTOR_NAME = "Dra. Mariana Oliveira";
const PATIENT_NAME = "Marcos Vinícius Santana";
const OFFLINE_TEXT = "Lombalgia há 5 dias, escrita sem rede.";
const OTHER_TAB_PLAN = "Plano gravado por outra aba.";
const LOCAL_DRAFTS_DB = "curadesk-local-drafts";

const recordListSchema = z.object({
  data: z.array(z.object({ id: z.string(), updatedAt: z.string() })),
});

/** The secretary checks Marcos in for Clínica Geral with Dra. Mariana, without an appointment. */
async function checkIn(reception: Page): Promise<void> {
  await reception.getByRole("button", { name: "Check-in avulso" }).click();
  const dialog = reception.getByRole("dialog");
  await dialog.getByLabel("Paciente", { exact: true }).fill(PATIENT_NAME);
  await dialog.getByRole("button", { name: new RegExp(PATIENT_NAME) }).click();
  await dialog.getByLabel("Profissional", { exact: true }).selectOption({ label: DOCTOR_NAME });
  await dialog
    .getByLabel("Especialidade", { exact: true })
    .selectOption({ label: "Clínica Geral" });
  await dialog
    .getByLabel("Consultório / sala", { exact: true })
    .selectOption({ label: "Consultório 2" });
  await dialog.getByLabel("Prioridade", { exact: true }).selectOption({ label: "Normal" });
  await dialog.getByRole("button", { name: "Confirmar check-in" }).click();
  await expect(dialog).toBeHidden();
}

/** From the doctor's home: "Chamar", "Iniciar Atendimento" and "Abrir Prontuário Clínico". */
async function openConsult(doctor: Page): Promise<string> {
  await doctor.goto("/atendimento");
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
  await current.getByRole("link", { name: "Abrir Prontuário Clínico" }).click();
  await expect(doctor.getByRole("heading", { level: 1, name: PATIENT_NAME })).toBeVisible();
  return new URL(doctor.url()).pathname;
}

/** The local copies this browser holds, as raw stored values flattened to text. */
function storedLocalCopies(page: Page): Promise<readonly string[]> {
  return page.evaluate(async (name) => {
    // The page's own handle to the database the app writes (the lint rule guards `src/`).
    // Opening a missing database would create it without its stores: look first.
    const existing = await window.indexedDB.databases();
    if (!existing.some((database) => database.name === name)) {
      return [];
    }
    return new Promise<string[]>((resolve, reject) => {
      const request = window.indexedDB.open(name);
      request.onerror = () => reject(new Error("The local copies could not be opened"));
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction("drafts").objectStore("drafts").getAll();
        all.onsuccess = () => {
          db.close();
          resolve(
            all.result.map((value: unknown) =>
              JSON.stringify(value, (_key, item: unknown) =>
                item instanceof Uint8Array ? new TextDecoder().decode(item) : item,
              ),
            ),
          );
        };
      };
    });
  }, LOCAL_DRAFTS_DB);
}

test("an unsaved draft survives a closed tab offline, and a stale signature is refused", async ({
  browser,
  browserProblems,
}) => {
  // Requests sent while the network is down fail in the console, as the test intends.
  browserProblems.expect(/ERR_INTERNET_DISCONNECTED/);
  const reception = await signIn(browser, SECRETARY);
  await checkIn(reception);
  await reception.context().close();
  await resetStaffMfa([DOCTOR.email]);
  const firstTab = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });
  const context = firstTab.context();
  const encounterPath = await openConsult(firstTab);

  await test.step("the doctor writes with the network down; only an encrypted copy stays", async () => {
    await firstTab.getByLabel("S — Subjetivo", { exact: true }).fill(OFFLINE_TEXT);
    await context.setOffline(true);
    await firstTab.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(
      firstTab.getByText("Erro de comunicação ao salvar o rascunho do prontuário.").first(),
    ).toBeVisible();
    await expect.poll(() => storedLocalCopies(firstTab)).toHaveLength(1);
    const [stored = ""] = await storedLocalCopies(firstTab);
    expect(stored).not.toContain("Lombalgia");
    expect(stored).not.toContain("subjective");
    await firstTab.close();
  });

  const doctor = await context.newPage();
  await test.step("back online, the reopened encounter offers the text, restored on request", async () => {
    await context.setOffline(false);
    await doctor.goto(encounterPath);
    const banner = doctor.getByRole("region", {
      name: "Texto não salvo encontrado neste computador",
    });
    await expect(banner).toBeVisible();
    await expect(doctor.getByLabel("S — Subjetivo", { exact: true })).toHaveValue("");
    await banner.getByRole("button", { name: "Recuperar texto não salvo" }).click();
    await expect(doctor.getByLabel("S — Subjetivo", { exact: true })).toHaveValue(OFFLINE_TEXT);
    await doctor.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(doctor.getByText("Rascunho do prontuário salvo com sucesso.")).toBeVisible();
    await expect.poll(() => storedLocalCopies(doctor)).toHaveLength(0);
  });

  await test.step("a save from another tab before the signature makes the server refuse it", async () => {
    const encounterId = encounterPath.split("/").at(-1) ?? "";
    await doctor.route("**/api/v1/clinical-records/*/sign", async (route) => {
      // Another tab of the same doctor saves between this tab's last save and its signature.
      const listed = await doctor.request.get(
        `/api/v1/clinical-records?encounterId=${encounterId}&limit=1`,
      );
      const [record] = recordListSchema.parse(await listed.json()).data;
      expect(record).toBeDefined();
      const saved = await doctor.request.patch(`/api/v1/clinical-records/${record?.id ?? ""}`, {
        headers: { "X-Clinic-Id": LEGACY_CLINIC_ID },
        data: { plan: OTHER_TAB_PLAN, expectedUpdatedAt: record?.updatedAt },
      });
      expect(saved.ok()).toBe(true);
      await route.continue();
    });
    await doctor.getByRole("button", { name: "Assinar e finalizar…" }).click();
    const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
    await close.getByRole("button", { name: "Só assinar" }).click();
    await expect(
      doctor.getByText(
        "Este prontuário foi alterado em outra janela ou dispositivo. Copie seu texto e recarregue a página.",
      ),
    ).toBeVisible();
    await doctor.unroute("**/api/v1/clinical-records/*/sign");

    await doctor.reload();
    await expect(doctor.getByLabel("P — Plano Terapêutico", { exact: true })).toHaveValue(
      OTHER_TAB_PLAN,
    );
    await expect(doctor.getByText("Prontuário Assinado")).toBeHidden();
  });

  await test.step("the doctor reviews the current version, signs and finishes", async () => {
    await doctor.getByRole("button", { name: "Assinar e finalizar…" }).click();
    const close = doctor.getByRole("dialog", { name: "Assinar e finalizar" });
    await close.getByRole("checkbox", { name: "Chamar o próximo paciente" }).uncheck();
    await close.getByRole("button", { name: "Assinar e finalizar" }).click();
    await expect(
      doctor.getByText("Prontuário assinado e atendimento finalizado com sucesso."),
    ).toBeVisible();
  });

  await test.step("signing out deletes the local copies' database", async () => {
    const menu = await openAccountMenu(doctor);
    await menu.getByRole("button", { name: "Sair", exact: true }).click();
    await expect(doctor).toHaveURL(/\/login$/);
    const databases = await doctor.evaluate(async () =>
      (await window.indexedDB.databases()).map((database) => database.name),
    );
    expect(databases).not.toContain(LOCAL_DRAFTS_DB);
  });
});
