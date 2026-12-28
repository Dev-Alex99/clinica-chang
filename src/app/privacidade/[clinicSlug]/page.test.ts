import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { closeDbPool } from "@/db";
import { clinics } from "@/db/schema";
import { withSessionRole } from "@/test/database-roles";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import PrivacyNoticePage, { generateMetadata } from "./page";

describe("/privacidade/[clinicSlug] page and 404 boundary", () => {
  let databases: TestDatabases;
  let activeClinic: TestClinic;
  let suspendedClinic: TestClinic;
  let activeSlug: string;
  let suspendedSlug: string;

  async function slugOf(clinic: TestClinic): Promise<string> {
    const [row] = await databases.owner
      .select({ slug: clinics.slug })
      .from(clinics)
      .where(eq(clinics.id, clinic.clinicId));
    if (row === undefined) {
      throw new Error("test clinic not found");
    }
    return row.slug;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    activeClinic = await createTestClinic(databases);
    suspendedClinic = await createTestClinic(databases);
    await databases.owner
      .update(clinics)
      .set({ displayName: "Clínica Aviso Ativa", status: "ACTIVE" })
      .where(eq(clinics.id, activeClinic.clinicId));
    await databases.owner
      .update(clinics)
      .set({ displayName: "Clínica Aviso Suspensa", status: "SUSPENDED" })
      .where(eq(clinics.id, suspendedClinic.clinicId));

    activeSlug = await slugOf(activeClinic);
    suspendedSlug = await slugOf(suspendedClinic);

    await closeDbPool();
    vi.stubEnv("DATABASE_URL", withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"));
  });

  afterAll(async () => {
    await closeDbPool();
    vi.unstubAllEnvs();
    await databases.end();
  });

  it("triggers Next.js notFound() for an unknown clinic slug", async () => {
    await expect(
      PrivacyNoticePage({ params: Promise.resolve({ clinicSlug: "clinica-inexistente-404" }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK;404") });

    const metadata = await generateMetadata({
      params: Promise.resolve({ clinicSlug: "clinica-inexistente-404" }),
    });
    expect(metadata.title).toContain("Aviso de privacidade não encontrado");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("triggers Next.js notFound() for a suspended clinic slug", async () => {
    await expect(
      PrivacyNoticePage({ params: Promise.resolve({ clinicSlug: suspendedSlug }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK;404") });

    const metadata = await generateMetadata({
      params: Promise.resolve({ clinicSlug: suspendedSlug }),
    });
    expect(metadata.title).toContain("Aviso de privacidade não encontrado");
  });

  it("renders the notice and clinic metadata for an active clinic slug", async () => {
    const element = await PrivacyNoticePage({
      params: Promise.resolve({ clinicSlug: activeSlug }),
    });
    expect(element).toBeTruthy();

    const metadata = await generateMetadata({
      params: Promise.resolve({ clinicSlug: activeSlug }),
    });
    expect(metadata.title).toBe("Aviso de Privacidade — Clínica Aviso Ativa");
  });

  it("has no root loading.tsx that would flush HTTP 200 before notFound() runs", () => {
    expect(existsSync(resolve(process.cwd(), "src/app/loading.tsx"))).toBe(false);
  });
});
