import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics } from "@/db/schema";
import { listPublicClinics } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { buildPrivacyNotice, privacyNoticeText } from "./privacy-notice-content";
import { getPublicPrivacyNotice } from "./privacy-notice-service";

describe("Public privacy notice per clinic (legal tickets 3-4)", () => {
  let databases: TestDatabases;
  let withDpo: TestClinic;
  let withoutDpo: TestClinic;
  let suspended: TestClinic;

  async function slugOf(clinic: TestClinic): Promise<string> {
    const [row] = await databases.owner
      .select({ slug: clinics.slug })
      .from(clinics)
      .where(eq(clinics.id, clinic.clinicId));
    if (row === undefined) throw new Error("test clinic not found");
    return row.slug;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    withDpo = await createTestClinic(databases);
    withoutDpo = await createTestClinic(databases);
    suspended = await createTestClinic(databases);
    await databases.owner
      .update(clinics)
      .set({
        legalName: "Clínica Aviso Ltda",
        cnpj: "11.222.333/0001-81",
        phone: "(73) 3284-1234",
        email: "contato@aviso.test",
        dpoName: "Ana Encarregada",
        dpoEmail: "dpo@aviso.test",
        dpoPhone: "(73) 99999-0000",
      })
      .where(eq(clinics.id, withDpo.clinicId));
    await databases.owner
      .update(clinics)
      .set({ phone: "(71) 3000-0000", email: "recepcao@semdpo.test" })
      .where(eq(clinics.id, withoutDpo.clinicId));
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, suspended.clinicId));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("serves the clinic's own data and its encarregado, found by slug", async () => {
    const notice = await getPublicPrivacyNotice(await slugOf(withDpo), databases.app);
    expect(notice).toMatchObject({
      legalName: "Clínica Aviso Ltda",
      cnpj: "11.222.333/0001-81",
      dpoName: "Ana Encarregada",
      dpoEmail: "dpo@aviso.test",
    });

    const text = privacyNoticeText(buildPrivacyNotice(notice ?? fail(), "CuraDesk"));
    expect(text).toContain("Ana Encarregada");
    expect(text).toContain("dpo@aviso.test");
    expect(text).toContain("Clínica Aviso Ltda");
    expect(text).not.toMatch(/\[|\]/);
  });

  it("names the clinic's own contact when no encarregado is set, never a placeholder", async () => {
    const notice = await getPublicPrivacyNotice(await slugOf(withoutDpo), databases.app);
    const built = buildPrivacyNotice(notice ?? fail(), "CuraDesk");
    expect(built.contact).toMatchObject({
      isClinicFallback: true,
      email: "recepcao@semdpo.test",
      phone: "(71) 3000-0000",
    });
    const text = privacyNoticeText(built);
    expect(text).toContain("recepcao@semdpo.test");
    expect(text).not.toMatch(/\[|\]|NOME|E-MAIL DO ENCARREGADO/);
  });

  it("finds nothing for an unknown, malformed or suspended clinic's slug", async () => {
    expect(await getPublicPrivacyNotice("clinica-que-nao-existe-xyz", databases.app)).toBeNull();
    expect(await getPublicPrivacyNotice("../Etc Passwd", databases.app)).toBeNull();
    expect(await getPublicPrivacyNotice(await slugOf(suspended), databases.app)).toBeNull();
  });

  it("lists the active clinics' notices for the index page, without the suspended one", async () => {
    const listed = await listPublicClinics(databases.app);
    const slugs = listed.map((entry) => entry.slug);
    expect(slugs).toContain(await slugOf(withDpo));
    expect(slugs).not.toContain(await slugOf(suspended));
  });
});

function fail(): never {
  throw new Error("expected a notice");
}
